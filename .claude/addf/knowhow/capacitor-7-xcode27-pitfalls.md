---
title: Capacitor 7 の罠（SPM・UIScene・ATS・Android SDK ルート）
created: 2026-12-01
last_verified: 2026-12-02
depends_on:
  - package: "@capacitor/cli 7.6.11"
  - tool: Xcode 27.1 (iOS 27 SDK)
status: active
---

# Capacitor 7 の罠（SPM・UIScene・ATS・Android SDK ルート）

Plan 0002（Phase 1）で Capacitor 7 の iOS プロジェクトを SPM 構成で立ち上げたときに踏んだ罠。
いずれも 2026-12-01 時点の @capacitor/cli 7.6.11 + Xcode 27.1 での実測。

## 発見した知見

### 罠1: `cap add ios --packagemanager SPM` が CocoaPods チェックで止まる（CLI バグ）

- `dist/index.js` の add コマンドは `getPackageManager(config, packagemanager?.toLowerCase())` と
  **小文字化してから** `=== 'SPM'` と比較するため絶対に一致せず、packageManager は常に
  'Cocoapods' になり、pod の存在チェックで失敗する。一方テンプレート選択（`ios-spm-template.tar.gz`）
  は元の大文字 `'SPM'` で判定するので、チェックさえ通れば SPM テンプレートが展開される
- **回避**: `exit 0` するだけの `pod` シムを PATH 先頭に置いて `cap add ios --packagemanager SPM` を
  実行する。テンプレート展開後の pod install は失敗するが、展開自体は済んでいる。
  以後は `ios/App/CapApp-SPM` の存在から SPM モードが正しく判定されるので、`cap sync` で完結する

### 罠2: iOS 27 SDK は UIScene ライフサイクル必須（未対応アプリは起動時 SIGTRAP）

- Capacitor 7 のテンプレートは AppDelegate のみで、起動直後に
  `__UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption` で EXC_BREAKPOINT になる
  （ホーム画面に戻るだけでクラッシュに見えない。クラッシュログは ~/Library/Logs/DiagnosticReports/）
- **対応**: SceneDelegate を追加し、Info.plist に `UIApplicationSceneManifest`
  （`UISceneStoryboardFile: Main` + `UISceneDelegateClassName`）を書く。
  URL / Universal Link は Scene 側に届くため、`openURLContexts` / `continue` と、
  コールドスタート用に `willConnectTo` の `connectionOptions` から
  `ApplicationDelegateProxy.shared` へ転送する（missRirica-client の SceneDelegate.swift が実例）
- あわせて Xcode 27 は deployment target 15.0 未満を拒否する（テンプレートは 14.0）

### 罠3: `cap sync` が矛盾した Package.swift を毎回再生成する

- deployment target を 18.x にすると、sync は `platforms: [.iOS(.v18)]` を書くのに
  ヘッダは `// swift-tools-version: 5.9` のまま → `.v18` は tools 6.0 以降の語彙なので
  SPM 解決が「'v18' is unavailable」で失敗する。手で直しても **sync のたびに 5.9 に戻る**
- **対応**: sync 直後に tools version を 6.0 へ書き換える後処理を npm script に連結する
  （`script/fix-capapp-spm.mjs`。素の `npx cap sync` を使わず `npm run sync` を使う運用）

### ATS: `*.localhost` への平文 HTTP はデフォルトで遮断される

- ATS は `localhost` 単体や 127.0.0.1 は免除するが、`dev1.localhost` のような
  **サブドメインは対象外**で、WKWebView の fetch が TypeError（Load failed）になる
- **対応**: Info.plist の `NSAppTransportSecurity` → `NSExceptionDomains` に `localhost` を
  `NSIncludesSubdomains: true` + `NSExceptionAllowsInsecureHTTPLoads: true` で登録する。
  https のインスタンスには影響しない

### Android: Homebrew cask の cmdline-tools は SDK ルートが別

- `brew install --cask android-commandlinetools` の avdmanager / sdkmanager は、
  **cask のディレクトリ自身を SDK ルート**とみなす。`sdkmanager --sdk_root=~/Library/Android/sdk`
  でパッケージを入れても、cask 側の avdmanager からはシステムイメージが見えず AVD 作成に失敗する
- **対応**: `sdkmanager --sdk_root=$HOME/Library/Android/sdk "cmdline-tools;latest"` で
  cmdline-tools をそのルート配下にも入れ、以後は
  `~/Library/Android/sdk/cmdline-tools/latest/bin/` のものを使う（gradle は
  `android/local.properties` の sdk.dir で同じルートを参照させる）
- JDK は `brew install openjdk@21`（formula 版。cask の temurin と違い sudo 不要）+
  `JAVA_HOME=/opt/homebrew/opt/openjdk@21`。Gradle 8.11 / AGP（compileSdk 35）で動作確認済み

### その他の小ネタ

- iOS シミュレータのビルドは、このセッションのビルドツールが「ビルド中のファイル編集」で
  ビルドを打ち切る。編集を終えてからビルドする
- iPhone Duo（二画面シミュレータ）は閉じた状態（外側画面）だとアプリが表示されない。
  `set_posture open` してから検証する

### xcodebuild の「成功に見える失敗」（2026-12-01 追記）

- **`xcodebuild ... | tail` はパイプ先の終了コードしか見えない**。destination 解決失敗などで
  xcodebuild が即死していても exit 0 に見え、`BUILD SUCCEEDED` の無い出力に気づかない限り
  **古い成果物（App.app）を掴んで検証し続ける**。ログはファイルへリダイレクトし、
  `echo "exit=$?"` で本体の終了コードを確かめること
- destination はシミュレータ名（`name=iPhone 17 Pro`）だと、同名デバイスや複数ランタイムが
  あるとき解決に失敗することがある。**UDID 指定（`id=<UDID>`）が確実**
- Debug-iphonesimulator の成果物ディレクトリは**全シミュレータ機種で共有**される。
  「別の機種向けにビルドしたはずなのに内容が古い」ときは、直前のビルドが実は失敗していて
  前機種のビルド結果を見ている可能性を疑う（成果物内のファイルの mtime を見ると分かる）
- WebView 側だけの反復にはそもそも xcodebuild を回さない: `server.url` の開発モード
  （webview-dev-mode スキル、`script/dev-server.mjs`）なら `npm run build:shell` → アプリ再起動で済む

### standalone 配信で Misskey frontend に足りないもの（シェル側で補ったもの）

- **上側セーフエリア**: frontend は `safe-area-inset-bottom` しか扱わない（上はブラウザ UI が
  占める前提）。シェルは `html #misskey_app { position: fixed; inset: env(safe-area-inset-top) 0 0 0; transform: translate(0) }`
  で containing block を作り、アプリ内の fixed/sticky を全部この要素基準にして解決した
  （launcher.css。ハッシュ付きクラスへの上書きが要らず、1.x 方式より壊れにくい）
- **Unicode 絵文字画像**: emoji-base.ts がルート相対 `/twemoji/*.svg`・`/fluent-emoji/*.png` を
  参照するため、シェルオリジンでは 404 になる。img の error を capture で拾い接続先
  インスタンスの同パスへ1回だけ差し替える（launcher.js。`<img>` 表示に CORS 不要）

## Share Extension とローカルプラグイン（Plan 0012 Phase B、2026-12-02）

- **アプリ内ローカルプラグイン（CAPPlugin + CAPBridgedPlugin）は自動登録されない**。
  `Capacitor.Plugins.X` が undefined のまま静かに失敗する。CAPBridgeViewController
  サブクラスの `capacitorDidLoad` で `bridge?.registerPluginInstance(XPlugin())` を呼ぶ
  （ViewController.swift に実装例）。npm 配布のプラグインと違い sync では配線されない
- **@capacitor/app は Capacitor 3 以降コアではない**。appUrlOpen / getLaunchUrl には
  npm install @capacitor/app + sync が必要（未導入だと URL イベントが一切来ない）
- **Share Extension ターゲットの追加は xcodeproj gem（fastlane の bundle に同梱）で
  スクリプト化できる**（ios/App/add_share_extension.rb、冪等）。罠: `new_target` は
  `PRODUCT_NAME` を設定せず、空のまま `.appex` を生成して
  「Multiple commands produce …/.appex」で落ちる → `PRODUCT_NAME = $(TARGET_NAME)` を明示する
- **拡張 → 本体の起動（responder chain の openURL トリック）はシミュレータ（iOS 26）では
  不発**だった。本体側の受け皿を3経路（起動時 / appUrlOpen / resume）に置いておけば、
  ユーザーが手でアプリへ戻るだけで着地する。拡張の UI は「MissRirica を開くと投稿画面に
  なります」の案内を出して completeRequest する
- App Group（group.space.riinswork.missririca）はシミュレータでは追加作業なしで有効。
  実機 / TestFlight では Apple Developer ポータルでの App Group 識別子の登録と
  拡張用プロファイル（sigh）が必要になる（未実施 — Plan 0012 の残作業）
- デバッグ: App Group の UserDefaults は
  `xcrun simctl get_app_container <udid> <bundle> groups` のパスから読めるが、
  **cfprefsd のフラッシュ前はディスクの plist が空に見える**ことがある（アプリからは見える）

## WKWebView の2つの罠（2026-12-02、設定永続化バナー調査で確定）

- **StorageManager（navigator.storage）は JS からシムできない**。インスタンスへの
  `persist = fn` 代入も `Object.defineProperty(Object.getPrototypeOf(navigator.storage), ...)`
  も黙って無効化され、ネイティブ実装のままになる（probe で `fn=[native code]` を実測）。
  Chromium（Android WebView / Playwright）では代入が効くので、iOS だけ別経路
  （fork 側で UI を出さない等）が必要
- **カスタムスキーム（capacitor://）でもシェルの JS/CSS がキャッシュされ、
  アプリを再ビルド・再インストールしても古いコードが動き続けることがある**。
  「成果物には入っているのに挙動が変わらない」ときはまずこれを疑い、
  `xcrun simctl uninstall` で確かめる。恒久対策として build-shell が index.html の
  launcher.js / launcher.css 参照にビルドごとの `?v=` クエリを付与する（2026-12-02 導入）。
  検証テク: ファイル先頭に無条件 `window.alert('PROBE: ...')` を置くと
  「どのファイルが実行されているか」を確実に切り分けられる（トーストは
  起動トーストに上書きされて見えないことがある）
- **シミュレータへの合成タッチでは WebKit のエッジスワイプ（back-forward gesture）を
  再現できない**。Safari（対照実験）でも synthetic edge swipe で戻れなかった。
  **実機での結論（2026-12-02）: allowsBackForwardNavigationGestures は pushState だけの
  SPA でも発火する**（「SPA では発火しない」という当初の推測は誤りだった）。
  MissRirica はこれを正とし、シェルの JS エッジスワイプ実装は撤去した（Android は
  OS の戻るジェスチャ → BridgeActivity の WebView.goBack() が同等機能）。
  なおシミュレータを手で操作する場合も、画面端ぴったりからドラッグしないと
  ジェスチャが始まらない（少しでも内側から始めると不発。オーナー実測）

## WKWebView: 失敗画像の大量リロードループが click 合成を止める（2026-12-02、実機フリーズの根本原因）

- **症状**: 画面全体で click だけが死ぬ（touchstart / :active / ツールチップは生きる）。
  エッジスワイプ（history.back）や画面遷移で復帰する。JS エラーなし・見えないオーバーレイなし
  （3本指診断で確認）
- **原因**: リモートカスタム絵文字の `/emoji/` がルート相対で 404 →「error 時に src 差し替え」
  救済 → Misskey 側の errored で img 破棄 → 再マウント → 404…のループが、301 リダイレクトを
  含む画像リクエストを大量発生させ続け、WKWebView の click イベント合成が止まる
  （正確な内部機構は未特定だが、ループ除去でフリーズは再現しなくなった。オーナー実機で確認）
- **教訓**: standalone 配信でルート相対アセットの「エラー後救済」を実装するときは、
  **対象コンポーネントが error を自前処理していないか**を必ず確認する（misskey-standalone-frontend.md
  の該当節参照）。エラー→リトライのループは表示崩れだけでなく **入力系の停止**まで引き起こす
- 診断手段: シェルの3本指 800ms 長押し診断（エラーリングバッファ + 入力イベントトレース24件）。
  click が trace に出ていなければ合成停止、出ていれば捕食と切り分けられる

## プロジェクトへの適用

- missRirica-client の iOS プロジェクトは SPM 構成で、ここに書いた対応がすべて入っている。
  `cap add` をやり直すとき・Capacitor を更新するときに再発しうるので、この罠一覧と突き合わせる
- Capacitor CLI の更新で罠1・罠3が直ったら、pod シムの手順と fix-capapp-spm.mjs は不要になる。
  更新時に `npm run sync` の出力（「修正しました」が出なくなるか）で確認できる

## 注意点・制約

- いずれも @capacitor/cli 7.6.11 の実装を読んで特定した挙動で、パッチバージョンで変わりうる
- deployment target 18.2 は frontend のビルドターゲット（safari18.2）に合わせた判断。
  ストア提出時にサポート下限を再考する余地がある（Progress 2026-12-01 の日記参照）

## 参照

- missRirica-client: `script/fix-capapp-spm.mjs`、`ios/App/App/SceneDelegate.swift`、
  `ios/App/App/Info.plist`
- Capacitor CLI の該当コード: `node_modules/@capacitor/cli/dist/index.js`（getPackageManager）、
  `dist/ios/common.js`（checkCocoaPods）、`dist/config.js`（determinePackageManager）
