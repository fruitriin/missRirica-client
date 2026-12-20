# CLAUDE.repo.md

MissRirica 2.0 — Misskey 用 iOS/Android クライアントのリブート。
このリポジトリは薄い Capacitor シェル + 司令塔（計画・ドキュメント・統合スクリプト）。
Misskey 本体への差分は別リポジトリ [misskey4ririca](https://github.com/fruitriin/misskey4ririca) の
`ririca/*` 機能ブランチとして管理する（MISTEMS 式・rebase 前提）。

# プロジェクト種別

このリポジトリは **ADDF 利用プロジェクト** です。

# 正典ドキュメント（タスク着手前に読む）

- [README.md](README.md) — アーキテクチャと設計原則3箇条
- [docs/ririca-diff-spec.md](docs/ririca-diff-spec.md) — 本家 Misskey に対する差分の仕様書（U1〜U6）。機能ブランチ実装の正
- [docs/branch-history.md](docs/branch-history.md) — 1.x 系の教訓。設計判断に迷ったらここに戻る
- [docs/design.md](docs/design.md) — MissRirica が出す画面と文言の方針（知らなくてよいことに踏み込まない・当然のことは省く・驚き最小）。
  Riricaメニュー・通知・案内の文言を足したり変えたりするときに読む

# 2つのリポジトリの役割分担（最重要規約）

- **misskey4ririca**（fork 側）: 差分は「汎用の拡張ポイント」に限定。Capacitor・OneSignal・
  デバイス固有コードを入れない。フォーマットを本家から変えない（prettier 差分の混入禁止）。
  機能ブランチは upstream/develop に対して rebase 可能な状態を維持し、
  意味のあるコミットに圧縮しておく
- **missRirica-client**（このリポジトリ）: ネイティブ実装・Riricaメニュー（シェルの画面。コード上の名前は launcher）・統合スクリプト・計画

fork 側での作業もこのリポジトリの Plan として管理する（worktree 越しに実施）。

## コミットログ規約

日本語で書く。形式:

```
[領域] 変更内容の要約

詳細説明（必要な場合）
```

領域の例: `[docs]` `[shell]` `[script]` `[fork]`（misskey4ririca 側作業の記録）`[addf]`

## テスト（ビルド・Lint）

シェル（このリポジトリ）のコマンド:

- `npm run build:frontend` — submodule `misskey/` の依存インストールとフルビルド（`built/_frontend_vite_` を生成する）
- `npm run build:shell` — `www/` を組み立てる（build:frontend 済みが前提）
- `npm run sync` — `www/` 再組み立て + `cap sync` + CapApp-SPM の tools version 修正。
- `npm run sync:store` / `npm run sync:store:ios` / `npm run sync:store:android` — ストアのビルド用（2.0.4 から）。`script/bundled-variants.json` の variant（2026.11.1・io・mistems）だけを同梱して sync し、その variant のソースマップを Sentry に上げる（下の Sentry の項）。
  同梱のシェルの指紋も `script/store-shell-hashes.json` に package.json の version のぶんとして記録する（OTA の採番で n = 0 を見分けるため。ライブアップデートの「版の付け方」）。**ストアに出したビルドの記録はコミットする**。手元の確認だけなら `RIRICA_SKIP_STORE_SHELL_RECORD=1` で記録しない。
  **審査に出すビルドは、シェルの変更をコミットした作業ツリーで組む**（未コミットの変更があると記録に `dirty` が付き、OTA の採番はその記録を使わずにシェルの更新〔n = 1〕として数える）。
  fastlane の `ios beta` は `npm run sync:store:ios`（iOS のみ同期）を使う。**Android のリリースのビルド（`bundleRelease`・`assembleRelease`）の前は `npm run sync:store:android`（または `npm run sync:store`）を実行する**（`sync:store:ios` だけでは Android の assets は更新されず、`npm run sync` だと全 variant が入ってアプリが大きくなる）。
  ほかの variant は OTA の版にだけ入れ、使う端末が取りに行く（下の「ライブアップデート」の「同梱を絞る」）。
  **素の `npx cap sync` を使わない**（tools version 修正が当たらず SPM 解決が壊れる）
- `npm run build` — build:frontend + build:shell の合成
- frontend variant: `fish script/build-all-flavors.sh` が upstream 月次タグ /
  io / mistems の各 flavor を統合（cherry-pick 方式）→ ビルド → `frontends/<flavor>/` へ退避する
  （対象の定義は同スクリプト内。済みの flavor はスキップ）。build:shell は frontends/ の全
  flavor を `www/vite/<flavor>/` に展開し、同梱言語を ja-JP / ja-KS / en-US に間引き、
  テキスト中の絶対パス `/vite/` を `/vite/<flavor>/` に書き換える
- `npm run lint` — ESLint（`script/`・`src/`・`test/`）
- `npm test` — シェルの node:test（`test/shell/`。variant の判定の表など）
- 更新サーバー（`updater/`）: `cd updater && npm test`（vitest）/ `npm run typecheck`
- 埋め込みの中継ページ（`embed/`、Cloudflare Workers。本番: https://ririca.riinswork.space/yt/*・旧 workers.dev 併設: https://missririca-embed.riinsworkspace.workers.dev）:
  `cd embed && npm test`（node --test、依存なし）/ `npm run deploy`。YouTube の埋め込みの Referer 対策で、
  シェルの `src/shell/embed-relay.js` が埋め込みの src をここへ書き換える。動画 ID とプレイヤー引数の許可リストだけを受け取り、
  ログを残さない（observability 無効）。許可リストはシェルと中継ページの両方に持つので、変えるときは両方を直す
- dev インスタンスのログイン経路検証: `node script/dev-login.mjs [instanceUrl]`（既定 dev1。
  ローカル開発ホスト以外は拒否する — dev 専用）。固定テストユーザー（pushtest01）の確保 →
  パスワードログイン → sw/register / unregister までをプロセス内で完結させ、
  **ログインで得たトークンを出力しない**（固定パスワード自体は公開された dev 専用値）。
  `--show <endpoint>` でサーバー側の購読残存確認もできる
  （エージェントは signin まわりの検証にこのスクリプトを使い、トークンを直接扱わないこと）
- シェルの見た目調整など web 側だけの反復は **webview-dev-mode スキル**を使う
  （`node script/dev-server.mjs 4780` + capacitor.config.json の `server.url`。
  ネイティブ再ビルド不要になる。リリース前の解除は fastlane がガードする）
- iOS ビルド: `xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=<機種名>' build`（SPM 構成。CocoaPods は不要）
- iOS 実機へのデバッグ直送（有線。TestFlight 不要）: `xcrun devicectl list devices` で UDID を取り、
  `cd ios/App && xcodebuild -project App.xcodeproj -scheme App -configuration Debug -destination 'id=<UDID>' -derivedDataPath build/device-debug -allowProvisioningUpdates -allowProvisioningDeviceRegistration -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" build`
  （API キーは fastlane/.env を source）→ `xcrun devicectl device install app --device <UDID> build/device-debug/Build/Products/Debug-iphoneos/App.app` → `... device process launch --device <UDID> space.riinswork.missririca`。
  端末の登録・開発プロファイル生成は自動（2026-12-02 の実証は ShareExtension を toggle off した
  状態で実施。拡張込みの開発署名は未検証）。初回は端末側でデベロッパモードの有効化を求められることがある
- Android ビルド: `cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew assembleDebug`
  （SDK は `~/Library/Android/sdk`（android/local.properties が参照）。avdmanager / sdkmanager も
  同ルートの cmdline-tools/latest/bin を使う — cask 直下のものは SDK ルートが別で AVD 作成に失敗する）
- Android エミュレータでローカル dev インスタンスに繋ぐ手順:
  `-writable-system` で起動 → `adb root && adb remount` → `/system/etc/hosts` に
  `127.0.0.1 dev1.localhost` を追記 → `adb reverse tcp:3080 tcp:3080`。
  平文 HTTP は `res/xml/network_security_config.xml`（localhost + サブドメイン）が許可する
- 統合: `fish script/ririca-統合.sh`（ririca-main の再生成。push は手動で force）
- push 中継（`relay/`、Cloudflare Workers。本番: https://ririca.riinswork.space/subscriptions・/push/*、旧 workers.dev 併設: https://missririca-push-relay.riinsworkspace.workers.dev。購読 endpoint が各 Misskey サーバー DB に残るため `ririca.riinswork.space` は手放さない前提で運用し、既存購読のため workers.dev も残す）:
  `cd relay && npm test`（RFC 8291 テストベクタ等）/ `npm run deploy` / `npm run tail`。
  FCM の鍵は `wrangler secret put FCM_SERVICE_ACCOUNT`（KV バインドは SUBS）。
  本番 relay は SSRF 防御のため `localhost` / プライベート IP / `http://` の `instanceUrl` を 400 で拒否する。ローカル開発インスタンスで push 購読を検証する場合は `cd relay && npx wrangler dev --env dev`（`ALLOW_LOCAL_DEV=true`）を使う
- 通知文面シミュレータ: `cd relay && npm run preview:notify` で
  `relay/tools/notify-preview/dist/notify-preview.html` を生成する（relay の buildNotification を
  esbuild でそのまま埋め込む 1 枚の HTML。通知の種類 × タイトル × 内容 × 絵文字除去を一覧表示）。
  文面ロジック（relay/src/fcm.ts・style.ts）を変えたら再生成して公開版
  （https://claude.ai/artifact/Hnjo1XgD3PgCXLCasX4VMi）を同じファイルで上書きする
- アセット再生成: `assets/logo.png`（1024px。`assets/icon.png` と同一で、ツールが読むのは logo.png）を
  差し替えて `npx @capacitor/assets generate --iconBackgroundColor '#1f2d23' --splashBackgroundColor '#1f2d23' --splashBackgroundColorDark '#16211a'`
  （2026-12-01 時点 @capacitor/assets 3.x。出力先は ios の Assets.xcassets と android の res。実行後に `npm run sync`）
- Sentry（組織 `riins-workspace-cp` / プロジェクト `missririca`）:
  - MCP: `.mcp.json` にホスト型 `https://mcp.sentry.dev/mcp/riins-workspace-cp/missririca`
    （このプロジェクトに限定）を登録してある。認証は OAuth で、**オーナーが Claude Code の
    `/mcp` から sentry を選んでブラウザでログインする**（トークンはファイルに書かない）。
    issue・イベント・スタックトレースの検索と参照、トリアージ（解決・担当）、ドキュメント検索ができる。
    Seer（AI の原因分析・修正案）は有料プランの機能で、無料の Developer プランでは使えない
  - CLI: 新しい Sentry CLI（npm の `sentry`。旧 `@sentry/cli` の後継）を devDependency に入れてある。
    `npx sentry issue list` / `issue view <ID>` / `event view` / `release create|finalize` /
    `sourcemap upload` など。組織・プロジェクトの既定値はリポジトリ直下の `.sentryclirc`
    （トークンなし）から読む。認証は**オーナーが `npx sentry auth login`（OAuth デバイスフロー）
    で行い**、資格情報は `~/.config/sentry/cli.db` に保存される。CI では環境変数
    `SENTRY_AUTH_TOKEN`（組織トークン `sntrys_...`）で渡す。`.sentryclirc` にトークンを書かない
  - variant のソースマップ（スタックが `packages/frontend/src/...` の行で読める）:
    1. variant のビルド（`build-frontend-flavor.sh` / `build-flavor-only.sh`）が
       `FRONTEND_SOURCEMAP=hidden` で vite を動かし（fork `ririca/standalone-frontend` 1af08029d2。
       このコミットを含まないベースではマップが出ず、以降は自動でスキップされる）、直後に
       `script/collect-sourcemaps-step.fish` が言語別バンドル（locale inliner の出力）に合わせた
       マップを `frontends/<flavor>/_sourcemaps_/` に取り出し、built からは .map を消す
    2. `npm run build:shell -- --sourcemaps` で www を組むときに `/vite/` → `/vite/<flavor>/` の書き換え分の列のずれを
       マップに反映し、配信する .js と .map の組を `sourcemaps/<flavor>/` に書く（www には .map を入れない。`--sourcemaps` を付けない通常の `build:shell` では古いマップ誤送信防止のため対象 flavor の `sourcemaps/<flavor>/` を掃除する）
    3. `node script/upload-sourcemaps.mjs [<flavor>...]` で Sentry に上げる。release は
       `missririca@<package.json の version>`、URL は `app:///vite/<flavor>/<lang>/<hash>.js`
       （`src/shell-sentry/entry.js` の rewriteFrame が iOS・Android・Web の URL をこの形にそろえる）。
       **package.json の version を上げたら上げ直す**（リリース名で突き合わせるため）
    - **ストアのビルドの同梱分は `sync:store*` が自動で上げる**（2026-12-16 から）。`build:shell:store` は `--sourcemaps` 付きで
      同梱する variant（`script/bundled-variants.json`）の `sourcemaps/<flavor>/` を作り、`sync:store`・`sync:store:ios`（fastlane の `ios beta`）・
      `sync:store:android` の最後の `npm run sourcemaps:store`（`upload-sourcemaps.mjs --store --optional`）が `missririca@<package.json の version>` に上げる。
      上げる前に `sourcemaps/<flavor>/` の .js が `www/vite/<flavor>/` と同じ中身かを確かめ、違えば上げない。
      Sentry の認証が無い・上げられないときは警告だけ出してビルドは止めない（あとで `npm run sourcemaps:store` を単独で実行し直す。
      ただし www を作り直す前に）。手元の確認だけで sync:store を使うときは `RIRICA_SKIP_SOURCEMAP_UPLOAD=1` で上げない。
      OTA の版（`+ota.…`）の分は従来どおり `ota-publish.mjs --sentry`。2.0.4 のストアのビルドの分は上がっていなかったので（2.0.3 までは手で上げていた）、
      2.0.4（iOS 29・Android 20007）の分は 2026-12-16 にビルド時のスナップショット（worktree の frontends.copy-20261210）から上げ直した
    - **マップの細かさは variant のビルドの rolldown の版で決まる**: rolldown 1.0〜1.1 系（io・nijimiss・2026.5.4〜2026.7.0）は、
      `renderChunk` がネイティブの `RolldownMagicString` を返すと（frontend-builder の `pluginRemoveUnrefI18n`）マップの解像度が約 1/10〜1/20 に落ち、
      `names` も空になる（1.2.16・1.3.4 では落ちない。2026-12-16 に rolldown 1.1.5 を直接動かして再現）。スタックの行がずれて見えるのはこのため。
      その plugin が JS の magic-string で `{ code, map }` を返すようにすれば 1.1.5 でも細かいマップになる。
      vite 7 系（2025.12.2・2026.3.2・haibala・signalsky・taiyme）のマップはさらに粗い（原因は未確認）
    - 確かめ方: Web（dev-server）でエラー報告をオンにし、**localStorage の `ririca:sentryDevReports` を `'on'` にして**
      （開発・検証の環境〔environment が web、接続先が localhost・*.localhost・*.orb.local、iOS シミュレータ・Android エミュレータ〕からの報告は
      既定で送らない。`src/shell-sentry/noise-filter.js` の isDevEvent）frontend のコードの中で例外を起こし、
      `npx sentry issue view <ID>` のスタックが `../../../packages/frontend/src/stream.ts:30` のように
      元のファイルと行（ソースの抜粋つき）で出ることを見る。試験の issue は `npx sentry issue resolve <ID>`
  - **Sentry チェックをするときは、毎回フィルタの更新を検討する**（2026-12-04 オーナー指示）。
    issue を読んで原因を見立てたら、MissRirica では直せない・直さない報告が混ざっていないかを見て、
    フィルタで落とすかどうかを判断し、結果を報告に書く（「フィルタの更新なし」もその旨を書く）。
    - 候補になりやすいもの: 利用者のスクリプト（AiScript のプラグイン・Play）の実行時エラー、
      設定画面からのテスト送信、Misskey 本体の画面のエラーで同じものが繰り返し来るもの、開発中の端末からの報告
    - 落とす場所は 2 つある。**端末側**は `src/shell-sentry/entry.js` の `beforeSend`
      （送る前に捨てる。シェルの JS なので OTA で配れる）。**Sentry 側**は受信フィルタや issue の無視・解決（CLI / MCP）。
      報告を減らしたいなら端末側、記録は残して通知だけ止めたいなら Sentry 側を選ぶ
    - フィルタは原因を隠す。MissRirica の不具合の可能性がある報告（シェル・ブリッジ・variant の同梱の問題）は落とさない。
      追加・変更はオーナーに提案してから行い、何を落としたかと理由を `entry.js` のコメントに残す
  - **Sentry チェックの進め方**（2026-12-06 時点の運用をまとめたもの）:
    - 報告では、issue 番号ごとに「何のエラーか」を一言添える（番号だけではオーナーが中身を思い出せない）
    - 各イベントの release を必ず見る。同梱（`missririca@2.0.x`）か OTA（`+ota.…`）か、修正の前か後かで扱いが変わる。
      タグ `variant`・`server_host`・`server_version`・`token_kind`（native / miauth / manual / visitor）・`kind`・`screen`・`shell_rev`（版名の n。シェルの更新の番号）で切り分ける
    - 扱いは 4 つ。直したら次の版で解決（`issue resolve <ID> --in missririca@<版>`。その版のイベントが届いて release ができるまでは失敗する）、
      MissRirica で直せない・直さないものはアーカイブ、原因が一過性（オフライン・裏での起動）なら解決、判断がつかないものは観察として残す
    - Misskey 本体の画面の不具合は、本家への Issue の下書きを `docs/upstream/` に置く（起票はオーナー）
    - **版の不一致（`[版の不一致] 同梱されていないサーバーのバージョン`）を見かけたら、variant を積極的に足す**（2026-12-06 オーナー方針）。
      必要な端末にしか配らない（OTA で使う variant だけを取りに行く）ので、作らない理由はない
      - fork（版の文字列に独自の接尾辞がある、`/api/meta` の repositoryUrl が本家以外）は、**1 サーバーしか見えなくても** variant を作る。
        手順は add-frontend-variant スキル。判定の規則（`script/variant-rules.json`）とテスト（`test/shell/variant-select.test.mjs`）も足す
      - 同じ `script/variant-rules.json` の `labels`（利用者に見せるサーバーの名前の表）にも代表のサーバーを足す（シェルのコードには表を持たないので、足してもアプリの更新の番号 n は上がらない）
      - fork の新しい版（例: io の `-io.3r` と同梱の `-mhq.3q`）なら、その variant を作り直す
        （io は番号だけの差でも都度作り直す。画面に変更の無い版を一覧で同じ扱いにする案は、端末では判定できず利用者への版の不一致の知らせも消せないので採らない。2026-12-14 オーナー判断）
      - 本家の版で同梱が近い版に落ちるだけなら、動いていれば記録として残す。近い版の frontend がそのサーバーに無い API を呼んで
        壊れている（例: 2024.11.0 のサーバーで `notes/show-partial-bulk`）なら、本家のタグの variant を足すか検討してオーナーに提案する
      - Misskey 以外の実装（Sharkey・Cluckey〔Plan 0018〕など）は対象外。版の文字列で区別できない fork（本家と同じ版を名乗るもの）も作らない
      - **ふだんの対応は `node script/variant-watch/run.mjs run` 1 本で行う**（Plan 0010、variant-watch スキル）。版の不一致の収集・分類・作り直し・新しい fork の追加・確かめ・
        fork への push・2.0 へのコミット・OTA の production までを進め、「確認が必要なもの」だけ見送って報告する。毎日 13:00 にスケジュールタスク `missririca-variant-watch-call`（`~/.claude/scheduled-tasks/`）が実装セッション（local_68f15731-d52e-42ce-a96f-8256f3a06eb0）へ `/variant-watch` を依頼する（2026-12-19 作成）。
        手で variant を作るのは、variant-watch が「確認が必要」として見送ったもの（tarball だけの fork・base がタグに固定されたものなど）を片付けるときに限る
      - variant-watch の状態は `node script/variant-watch/run.mjs status`（鍵・段・作るもの）、記録は `~/.cache/missririca-variant-watch/`
        （`state.json`・`history.json`・`logs/<runId>/`・`reports/<runId>.txt`）で見る。Misskey 以外の実装として除外したサーバーは `script/variant-watch/ignore.json`

品質ゲート Stage 1 は「lint + build:shell（build:frontend 済みが前提）+ iOS ビルド + Android ビルド」の通過とする。

## TestFlight 配布（fastlane）

ストアの版を出すときの順序と判断（ストアの更新が必要な変更の洗い出し・その版向けの OTA の先出し・hold・提出・取り下げ・公開）は `/store-release`（`.claude/skills/store-release/SKILL.md`）にまとめてある。

- 場所: `ios/App/`（Gemfile と `fastlane/`）。Ruby は mise の ruby + bundler を使い、
  gem はリポジトリ内 `ios/App/vendor/` に閉じる（`.bundle/config` は git 管理外のため、
  path 設定は下の初回手順で毎クローン実行する）
- 初回のみ: `cd ios/App && bundle config set --local path vendor/bundle && bundle install` を実行し、
  `fastlane/.env.example` を `.env` にコピーして App Store Connect API キー
  （key id / issuer id / .p8 パス）を記入する。`.env` と `.p8` はコミット禁止（.gitignore / .claudeignore 対象）
- 実行: `npm run build` 済みの状態で `cd ios/App && bundle exec fastlane ios beta`
  - **ShareExtension**: ポータル登録（App Group
    `group.space.riinswork.missririca` と App ID `space.riinswork.missririca.share`、
    両 App ID への Group 割当）とレーンの拡張署名（sigh 2本 + provisioningProfiles
    マッピング）は 2026-12-02 に対応済みで、**toggle_share_extension.rb による一時除外は
    不要になった**（スクリプト自体は切り分け用に残置。off のままの pbxproj /
    App.entitlements はコミットしない、は従来どおり）
  - **NotificationService（通知サービス拡張）**: Bundle ID
    `space.riinswork.missririca.nse`。レーンは拡張用プロファイルも sigh で取り、export に
    マッピングする。本体は通信通知の権限（`com.apple.developer.usernotifications.communication`）と
    Info.plist の `NSUserActivityTypes: INSendMessageIntent` を持つ。ターゲットは
    `add_notification_service.rb`（冪等）で追加した。動作確認は実機で行う
    （`xcrun simctl push` では拡張が呼ばれず、シミュレータには実配送も届かなかった。2026-12-02）
  - **リリース前チェック**: `capacitor.config.json` に開発用の `server` ブロック
    （webview-dev-mode スキル参照）が残っていないこと。残っているとレーンが
    `ensure_no_dev_server_url` ガードで中断する（解除手順もスキルに記載）
  - レーンの処理順: www/ の存在チェック → server.url ガード → 本番 OTA 鍵ガード → ASC 認証と TestFlight 最新ビルド番号 +1 の採番 →
    `npm run sync:store:ios` → sigh で App Store 用プロファイル取得 → Release を Archive し、
    キーチェーンの Apple Distribution 証明書 + sigh のプロファイルで export（match 不使用。
    クラウド署名は API キーにアクセス権が無く使わない）→
    ipa の aps-environment が production かを検証 → TestFlight へアップロード
  - アップロード後の処理完了は待たない。配布状況は App Store Connect で確認する
  - 前提: キーチェーンに有効なチーム 4Z474DZ677 の「Apple Distribution」の証明書があること
- バージョン: MARKETING_VERSION は `package.json` の `version` と合わせる（2.0.x。既存ストアアプリのアップデートのため、公開済みの
  1.5.x より大きい版が必要）。ビルド番号（CURRENT_PROJECT_VERSION）はレーンが xcargs 経由で
  自動採番するので手で上げない
- 暗号化申告: Info.plist に `ITSAppUsesNonExemptEncryption = NO` を設定済み（根拠は「標準の
  HTTPS/TLS のみで独自暗号の実装なし」。ATS の平文例外は localhost 系の開発用に限る）

## URL スキーマ

- `missririca://share?text=<本文>&url=<URL>&title=<題>&account=<entryId>` — 投稿画面を開く。
  text / url / title は Misskey 本家の `/share` ページへそのまま渡す（本文に連結表示される）。
  `account` は台帳 entry の id（省略時: 1アカウントなら直行、複数なら ActionSheet で選択、
  ゼロならトースト表示後に通常起動し、ログイン後に着地）
- Android は共有シート（ACTION_SEND, text/plain）にも出る。MainActivity が同スキーマの
  ACTION_VIEW に変換して Capacitor の appUrlOpen / launchUrl に乗せる
- シミュレータでの手動テスト: `xcrun simctl openurl booted 'missririca://share?text=hello'`、
  Android は `adb shell am start -a android.intent.action.VIEW -d 'missririca://share?text=hello'`
- iOS の共有シート掲載（Share Extension）は実装済み（テキスト・URL・画像・動画共有に対応。App Group 経由で本体へ受け渡し）
- `missririca://notification?id=&ririca_sub=&ririca_account=&ririca_open=&payload=` — 通知のタップ（2026-12-04）。
  Android の MainActivity が FCM の通知タップの intent をこの形に変換する（iOS は FirebaseMessaging の
  notificationActionPerformed で同じ data を受ける）。シェルは受け取ったアカウント（購読 id → 台帳 id →
  受け取ったユーザーの id）に切り替え、PWA の notificationclick と同じ画面を開く（規則は relay/src/open.ts）。
  外部からも開けるので、開く先はノート・ユーザー・フォローリクエスト・通知一覧・アンテナ・チャットの形に限る。
  シミュレータでは `xcrun simctl push <UDID> space.riinswork.missririca <payload.json>`（最上位に
  `payload`・`ririca_*`・`gcm.message_id`）を送ってバナーをタップする

## 実機での診断（Web インスペクタなしで原因を探る）

- **3 本指で 800ms 長押し**: 診断の表示を出す。今のパス、画面中央の最前面の要素、body 末尾の要素、
  直近の JS エラーと unhandledrejection（8 件）、入力イベントの記録（touch / pointer / click の直近 24 件）。
  「タップが効かない」ときに click が発火しているかを見る用途（launcher.js の riricaDiagLog / riricaInputTrace）
- **2 本指で 800ms 長押し**: ログイン済みの画面から Riricaメニューへ戻る
- **起動エラーの救済**: frontend の boot.js が「読み込みに失敗しました」を出したら、シェルが
  「保存データを消して開き直す／Riricaメニューに戻る」と「詳細」（エラーの型・プロパティ・cause・
  IndexedDB の状態・直前の通信）を重ねる。エラー報告がオンなら同じ内容を Sentry に送る
- **Sentry**: エラー報告（既定でオン。Riricaメニューでオフにできる）の内容は `npx sentry issue list` / `issue view <ID>` で読める（上の Sentry の項）

## Android の署名とテスト配布（2026-12-02 整備）

- リリース署名鍵: `~/.keystores/missririca-upload.jks`（リポジトリ外。パスワードは 1Password）。
  資格情報は `android/key.properties`（gitignore 対象）で、無ければ未署名で組める
- この鍵は Play のアップロード鍵リセット（2026-12-04 12:11 有効化）で登録した新鍵と同一。
  Play 提出・Firebase App Distribution の両方に使う
- テスト配布（Firebase App Distribution）: `./gradlew assembleRelease` 後に
  `firebase appdistribution:distribute android/app/build/outputs/apk/release/app-release.apk
  --app 1:1011229749297:android:23b814f2f86ee372aa2510 --project missririca
  --release-notes "..." --testers "..."`（テスターの追加はオーナーの了承を得てから）。
  2026-12-02 にコンソールで App Distribution を有効化し（Firebase アプリは小文字の
  `space.riinswork.missririca` = 「MissRirica 2.0 Android」。大文字の missRirica は 1.x 用）、
  2.0.0 (20000) を初回配布した。同じ APK を再実行するとアップロードは省かれ、配布だけ行われる
- 端末に入れるときの注意: Play 版 1.x・デバッグビルド・配布版（アップロード鍵）は署名がそれぞれ
  違い、上書きインストールできない（INSTALL_FAILED_UPDATE_INCOMPATIBLE）。入れ替えには
  アンインストールが必要で、アプリ内のデータ（アカウント台帳など）は消える
- Play 本提出には targetSdk 36 以上が必要（2026-08-31 以降の要件）。2026-12-03 に Capacitor 9
  （targetSdk/compileSdk 37・minSdk 26・AGP 9・Gradle 9.8.2）へ更新して満たした。
  Capacitor 9 の注意: iOS は SwiftUI 起動（App.swift が WebView の位置と帯 ThemeBand を持つ。UIKit の
  制約では配置できない）、Android は SystemBars の insetsHandling を disable にして MainActivity で
  セーフエリアを処理、`npx cap migrate` の Gradle wrapper 更新は JAVA_HOME が無いと失敗するので手で
  `./gradlew wrapper --gradle-version <版>`。リリース版は R8（コード圧縮）が既定で有効。versionCode は 20000 から 2.0 系を開始
- APK 実測: 12 variant 同梱で約 125MB（www 380MB が圧縮でこのサイズ）。2.0.4 からは 3 variant だけを同梱する（www 984MB → 182MB、2026-12-07）

## ライブアップデート（@capgo/capacitor-updater 9.0.1 の自前運用）

ネイティブのコードが変わらない更新（シェルの JS・CSS・画像、frontend variant の追加・更新）は、ストアを通さずに配る。
更新サーバーは `updater/`（Cloudflare Workers + R2 + KV。push 中継とは別の Worker）、配信は `script/ota-publish.mjs`。
知見は knowhow `capacitor-updater-self-hosted.md`。

- **何をライブアップデートにするか**（オーナー確認 1、2026-12-04）:
  Misskey の新しい版への追従・variant の追加と更新（fork の frontend の機能追加を含む。サーバー側の機能という整理）・
  不具合の修正・文言や見た目の手直し。**シェル（Riricaメニュー・通知・共有など MissRirica 自身の機能）の新機能はストア経由**。
  ネイティブ（Swift / Kotlin・プラグイン・capacitor.config.json）が変わるものは当然ストア経由
- **OTA を配る相手**（2026-12-18 オーナー方針）: **各プラットフォームでストアに出ている最新の版にだけ配る**。新しいストアの版が公開されたら、
  それより古い版向けの OTA（variant の追加・更新を含む）は出さない。古い版の端末には、ストアの更新のお知らせ（`config --store`）で更新を促す。
  OTA の版は native の版ごとで、iOS と Android を分けられない。そのため、両方の最新の版に `--native` を付けて出す
  （2026-12-19 から iOS・Android とも 2.0.6。2.0.6 の公開後、2.0.2〜2.0.5 には Plan 0025 を入れた最後の OTA〔`+ota.20261219.1`〕を出した）。
  OTA は `2.0` から出す。古い版向けの `ota/2.0.2-2.0.3`（worktree `../missRirica-client-wt-2.0.4`）・`ota/2.0.4-2.0.5`（worktree `../missRirica-client-wt-ota-205`）からはもう出さない
  （ブランチと worktree の片付けはオーナーの判断）
- **版の付け方**（2026-12-18 から、Plan 0024）: `<ストアの版>+ota.<n>.<m>`（例 `2.0.6+ota.3.2`）。ストアの版は package.json の version
  （= ネイティブの版）。プラグインは版の major.minor.patch がネイティブの版より小さいものを拒むので、**バンドルはストアの版ごとに出す**。
  Sentry の release は `missririca@<版名>`（ririca-assets.json の shellVersion が版名になる）。イベントにはタグ `shell_rev`（n）も付く
  - **n はシェル（MissRirica 自身のコード）の更新、m は同じシェルの上でのフォーク・バージョン（variant）の更新**の番号。
    n = 0 はストアの同梱と同じシェル（例 `2.0.6+ota.0.1` は同梱のシェルに variant だけ足した版）。シェルが変わったら n+1・m=0、variant だけなら m+1
  - **番号は `ota-publish.mjs` が自動で決める**。組んだ www のシェルの指紋（`script/lib/shell-hash.mjs`。`vite/`・素材・ririca-assets.json・
    更新ログ・サーバー候補・マップを除く）を、同じストアの版の直前の release の `shell.hash` と比べる。直前が無ければ、ストアのビルドのときの記録
    `script/store-shell-hashes.json`（`npm run sync:store*` が自動で書く。**コミットする**）と比べ、同じなら n = 0（`dirty` の付いた記録は使わない）。
    同じストアの版に新しい形の release が無ければ（古い形だけの場合を含む）、指紋が同梱の記録と同じなら `ota.0.1`、違う・記録が無ければ `ota.1.0` から始める。`--shell`（n を上げる）/ `--variants-only`（m を上げる）で上書きでき、決めた理由は出力に出る
  - 端末は **n が変わったときだけ「アプリを更新しました（2.0.6（更新 3））」**と知らせる。m だけの更新はトーストを出さず、使っている
    フォーク・バージョンが変わったときだけシステムメッセージに控えを残す（2026-12-18 オーナー回答）。利用者に見せる版は「2.0.6（更新 3）」（n = 0 と同梱は「2.0.6」）
  - 古い形 `<ストアの版>+ota.<YYYYMMDD>.<連番>`（2026-12-17 まで）は更新サーバーに残っている。updater は両方を受け付け、**古い形 < 新しい形**として並べる。
    新しい形の版を登録する前に、新しい形を扱える updater をデプロイしておく（ota-publish は古い updater だと止まる）
- **CHANGELOG.md の書き方**（Plan 0024）: シェルの変更だけを書く。見出しは `### アプリ 2.0.6+ota.<n>`（m は書かない。同じ n を複数のストアの版に
  配るときは `### アプリ 2.0.6+ota.3 / 2.0.5+ota.4` と並べる）。版名は配信の前に `--dry-run` の出力で確かめ、ずれたら直して組み直す
  （シェルの更新で決めた n の見出しが無ければ、ota-publish はファイルを上げる前に止まる。`--dry-run` は警告と書くべき見出しを出す）。
  ストアの版は `### ストア 2.0.6（…）`。n = 0 の OTA（variant だけ）と、variant の追加・作り直しは書かない
  （ota-publish が直前の release との差分から `script/variant-changelog.json` に自動で足し、`www/changelog-variants.json` として配る。この記録もコミットする）。
  2026-12-17 までの `### OTA <日付の版名>` の項目は書き換えない
- **鍵**: `node script/ota-keygen.mjs <リポジトリの外のディレクトリ> --key-id <名前>` で作る（秘密鍵・AES の鍵はコミットしない。
  本番の鍵は 1Password などに保管）。公開鍵は capacitor.config.json の `plugins.CapacitorUpdater.publicKey`。
  本番の鍵の指紋（keygen が表示する）は `script/ota-release-keys.json` に登録し、本番用の公開鍵を設定済みで稼働中
- **鍵のガード**: fastlane のレーン（`ensure_release_ota_public_key`）は、capacitor.config.json の publicKey の指紋が
  `script/ota-release-keys.json` に無ければ止まる（**開発用の鍵のままでは TestFlight に上げられない**）。
  `ota-publish.mjs` は鍵のディレクトリの公開鍵と capacitor.config.json の publicKey が違えば止まり、`--remote` では
  ota-release-keys.json に載った鍵しか使わない（`--plain` も使えない）
- **ファイルの配り先は 1 本だけ**（2026-12-16）: manifest の download_url は `https://ririca-cdn.riinswork.space/files/<keyId>/<sha256>`
  （R2 バケット missririca-updater のカスタムドメイン）。ゾーン riinswork.space の Cache Rule（`http_request_cache_settings`）で
  `/files/*` をエッジに 1 年キャッシュし、4xx/5xx はキャッシュしない。ファイルの名前は中身の sha256 なので、キャッシュを消す必要はない。
  - **R2 から毎回取る経路で配らない**。理由: キャッシュされず遅く、取得の後半で失敗しやすい（MISSRIRICA-5G の調査で、Cache Rule が無く
    `cf-cache-status: DYNAMIC` だったと判明）。更新サーバーの `/files/<sha>?k=`・r2.dev の公開 URL（無効のまま）・`--cdn`／`--no-cdn`（廃止）は使わない
  - `ota-publish.mjs` は本番では必ず CDN で組み、版を登録する前に実ファイル 1 件を GET して、CORS と `cf-cache-status`（DYNAMIC・BYPASS なら止まる）を確かめる。
    Worker の `/files` で組むのは `--local`（wrangler dev）だけ
  - 更新サーバーの `/files/<sha>?k=` は、2026-12-08 までに配った版（2.0.2・2.0.3 の `+ota.20261208.1` まで。download_url が workers.dev）の
    manifest のための受け口として残している。古い版をすべて取り下げたら消してよい
  - 確かめ方: `curl -s -D - -o /dev/null <download_url>` を 2 回実行し、2 回目が `cf-cache-status: HIT` になる（HEAD は常に DYNAMIC なので GET で見る）
- **配信の手順**（管理 API は読んでから書くので、配信のスクリプトを同時に 2 つ動かさない）:
  - 管理 API のトークン（32 文字以上）と署名鍵は、既定の場所 `~/.keystores/missririca-ota/` から読む
    （`admin-token` と `ota-private.pem`・`ota-public.pem`・`ota-session.json`）。環境変数 `OTA_ADMIN_TOKEN`・`OTA_KEY_DIR`
    （と `--key-dir`）があればそちらを優先する。スクリプトはトークンや鍵の中身を出力しない
  - ふだんの配信は `node script/ota-publish.mjs publish --remote --native <版> --promote --sentry` だけで動く
    （環境変数を前に付けないので、許可のルールは `Bash(node script/ota-publish.mjs *)` で足りる）
  1. `npm run build:frontend` / variant のビルド済みの状態で `node script/ota-publish.mjs publish --remote`
     （全 variant 入りの www を `.ota/staging` に組み、版名を決め〔上の「版の付け方」〕、R2 に無いファイルだけを上げて beta に出す。
     `--dry-run` で大きさと決まる版名・フォーク・バージョンの更新だけ見られる。beta を飛ばして production に出すなら上の `--promote` 付き）。
     登録できたら `script/variant-changelog.json` が更新されるので、コミットする。2 つのストアの版に続けて出す（`--native 2.0.6,2.0.5` など）ときは、
     版ごとに番号が決まる（シェルの指紋は同じでも、直前の release がストアの版ごとに違うため）
  2. TestFlight / App Distribution の端末で確かめる（beta のビルドは `config --beta ios:<ビルド番号>` で登録する）
  3. `node script/ota-publish.mjs promote <版名> --remote` で production にも出す
  4. Sentry のソースマップ: publish が表示する `upload-sourcemaps.mjs --release missririca@<版名>` を実行する（`publish --sentry` でも送れる）
- **審査中のビルドに配らない**: 審査に出したら `config --hold ios:<ビルド番号> --remote`、通ったら `--unhold`
- **ロールバック**: シェルは variant の画面が描かれた（`#misskey_app` に中身ができた）とき、または Riricaメニューを出したときに
  `notifyAppReady()` を呼ぶ。呼べないまま appReadyTimeout（20 秒）が過ぎると前の版へ戻り、端末はその版を取り直さない。
  variant の起動の失敗（boot.js のエラー表示）では、救済画面に「アプリに同梱の版に戻す」も出る。
  配った版に問題があれば `withdraw <版名> --remote`（端末は前の版を取り直す。戻す先が無ければ裏に回ったときに同梱の版へ戻る）。
  KV は最終的整合性（最大 60 秒）のため、**`withdraw` の直後 60 秒間は同じ native 向けの `publish` / `promote` を重ねないこと**。
  利用者側の逃げ道は 3 本指の診断の「同梱の版に戻す」
- **緊急停止**: `config --pause --remote`（全端末への配信を止める。再開は `--resume`）
- **ストアの更新のお知らせ**（2026-12-05）: `config --store ios:2.0.3 --remote`（Android は `android:2.0.3`）で、
  ストアで公開中の最新版を更新サーバーに覚えさせる。`/check` の応答に `store: { version, url }` が載り、ネイティブの版
  （`App.getInfo().version`）がそれより古い端末のシェルが「ストアに新しい版があります」と知らせる（Riricaメニューの版の下と、
  System Message のトースト。トーストは起動のたびに 1 回出し、「閉じる」はその起動のあいだだけ閉じる）。外すときは `--unstore ios`。
  - **完全公開になってから設定する**。段階的公開（Play の公開割合・App Store の段階的リリース）の途中で設定すると、
    まだ更新を受け取れない利用者にも出てしまう。審査を通っただけ（配信前）のときも設定しない
  - お知らせを出す処理はシェルの JS（`src/shell/store-update.js`・`live-update.js`・`launcher.js`）。
    **シェルの新機能だが、ストアの更新を促すためのものなので例外として OTA でも配る**（OTA で動いている端末にしか届かない。
    同梱のシェルのまま動いている端末には、その版の同梱に入るまで出ない）
  - 開くページは iOS が `https://apps.apple.com/app/id1659214999`、Android が Play の `space.riinswork.missririca`。
    `/check` の応答は署名されていないので、シェルは自分のアプリのストアのページ以外の URL を受け付けない
- 更新サーバーは `/manifest` でも `/check` と同じ判定（緊急停止・審査中のビルド・channel・取り下げ）をする。
  足りない variant を取りに行くときも、端末は保存したカタログではなくその場の `/check` の結果に従う
- 端末の動き: 起動時と前面に戻ったときに確認（応答を得てから 1 時間は確かめない）。Riricaメニューの「アプリの版」を押すとすぐ確認する。
  取得した版はアプリが裏に回ったときに切り替わる（Misskey の画面では「今すぐ再読み込み」も出す）。
  端末が使う variant（台帳のアカウント・14 日以内に使ったもの・既定）だけを取得し、今の版とひとつ前の版だけを残す
- **同梱に無い fork を初回ログインで選ぶ**: variant の判定の規則は、`ota-publish.mjs` が OTA の署名鍵で署名して
  catalog の `signedRules`（`{ keyId, body, sig }`。RSASSA-PKCS1-v1_5 / SHA-256）に載せる。シェルは ririca-assets.json の
  `rulesPublicKey`（build-shell が capacitor.config.json の publicKey を SPKI にしたもの）で確かめ、通ったときだけ今の版より新しい規則として使う
  （`src/shell/rules-signature.js`。確かめられなければ今の版の規則）。Riricaメニューを出したときと、ログインの判定の前（最大 5 秒待つ）に
  `/check` で catalog と規則を取り直す（10 分以内に取っていれば省く）。手元に無い variant は起動時に「準備・取得 NN%・開く」の表示を出して取る。
  OTA の取得は 1 本ずつ（裏での更新と重ならない）。**同梱を減らすのは、署名付きの規則を載せた OTA を配ってから**
- **同梱を絞る**（2.0.4 から。`script/bundled-variants.json`）: ストアのビルドには 2026.11.1（既定・取れないときの代わり）・io・mistems（審査用アカウント）だけを入れる。
  ほかの variant は、端末が初回ログイン・起動のとき（と「動作バージョン」で選んだとき）に OTA の版から取りに行く。取れなければ手元の近い版で開いて知らせ、次の起動でまた取りに行く。
  **そのストアの版向けの OTA（`--native <版>`）が /check で返らないと、同梱に無い variant を使う人は近い版で開くことになる**。ストアの更新ではプラグインが同梱の版に戻すので、既に使っていた人も同じ。
  そのため、ストアの版を出すときは次の順にする:
  1. 審査に出す前に `publish --remote --native <新しい版> --promote` で、その版向けの OTA（全 variant）を production に出す
  2. 審査に出したら `config --hold ios:<ビルド番号> --remote`（Android も）。審査の端末は同梱の 3 本だけで動く（審査用アカウントは mistems）
  3. 公開の操作の直前に hold を外す（App Store は「手動でリリース」、Play は管理対象の公開をオンにしておき、hold を外してから公開する）
  - **既定（`default`）を上げる時機**（2026-12-20 オーナーの決定）: 本家のその月の最初のリリース（例 2026.12.0）は公開から 14 日たってから、
    その月の 2 回目以降のリリース（例 2026.12.1）はいつでも上げてよい。ただし切り替えるのはストアの版を出すときだけで、既定を上げるためだけにストアの版は出さない
    （14 日はストアの版を組む日で数える。判断は `/store-release` の段 0）。既定は OTA の catalog にも載るので、書き換えたコミットから出す OTA は古いストアの版の端末の既定も変える。
    2026.12.0 は 2026-12-12 に公開されたので、2026-12-26 以降に組むストアの版（2.0.7 の見込み）で上げられる
- 手元での確認: `cd updater && npm run dev -- --persist-to <scratchpad> --var ADMIN_TOKEN:<トークン>` →
  `RIRICA_UPDATER_URL=http://localhost:8787 node script/build-shell.mjs --variants 2026.11.1`（ストアの版に見立てて variant を絞る）→
  `npx cap sync && node script/fix-capapp-spm.mjs`。capacitor.config.json に一時的に `"httpsOnly": false` を足す（http の localhost のため。
  **コミットしない**）→ `node script/ota-publish.mjs publish --local --key-dir <鍵>` → `config --local --beta ios:1`（Debug のビルド番号）
- 空き容量の判定は patch-package で手を当てている（`patches/@capgo+capacitor-updater+9.0.1.patch`、`npm install` の postinstall で当たる）。
  Capgo への提案の下書きは `docs/upstream/capgo-disk-check.md`。取り込まれたらプラグインを上げて手当てを外す
- Android の取得の進み具合（`DownloadService.calcTotalPercent`）も同じ patch で、10〜70 に丸める（70 で止まる）のを iOS と同じ線形に直している（ネイティブ 2.0.5 から）。
  シェルは `src/shell/ota-state.js` の `progressIsLinear` でネイティブの版を見て読み方を変える。提案の下書きは `docs/upstream/capgo-progress-scale.md`
- ストアの更新（ネイティブのビルドの変化）で差分のキャッシュ `capgo_downloads` を消さないのも同じ patch（ネイティブ 2.0.6 から）。新しいストアの版向けの OTA で、同梱に無い variant を取り直さずに済む。
  iOS は manifest の取得のあとに、どのバンドルからもハードリンクされていないキャッシュを消す。Android はハードリンクを作れないので、バンドルごとの記録で刈り込む（ネイティブ 2.0.7 から、Plan 0026）。
  取得のときに使うキャッシュの名前を `files/ririca_cache_refs/<id>.attempt` に書き、PENDING になったら `<id>.refs` にする。取得の成功後とアプリの `delete()` の後に、残っているバンドル（と current・next・fallback、24 時間以内の取得の途中）の記録に無いキャッシュを消す
  （実装は patch が足す `RiricaCachePruner.java`。ほかの取得が続いている・記録の無いバンドルがあるときは何も消さない。10 分以内に書かれたファイルは消さない）。ログは logcat の `RiricaCachePrune`。詳細は knowhow、提案の下書きは `docs/upstream/capgo-keep-cache-across-native-update.md`

## 既知の制約（~/.claude/my-environment.md も参照）

- fork 側の重い操作（rebase・統合）は submodule `misskey/` または worktree で行う
- **対話のセッションが `misskey/`・`frontends/` を長く触る（統合・variant の作り直し・全 variant のビルド）ときは、variant-watch の鍵を取る**:
  `node script/variant-watch/run.mjs lock acquire --owner <セッション名>`、終わったら `lock release`。鍵が取られていれば、定時の実行は始めずに報告だけする。
  逆に、鍵が variant-watch（kind: auto）に取られているあいだは、`misskey/` の統合と `frontends/` の入れ替えをしない（`status` で段を確かめる）
- misskey/ の git 操作は `git -C misskey …` で書く（`cd misskey && git …` は許可のルールに当たらず確認が出る）。
  fork の `ririca-main-*`・`base-*` の force push は日常のワークフロー（統合のたびに作り直すため）で、`git -C misskey push -f origin <branch>` は許可済み
- 旧ブランチ（origin/main = 1.5.3 実体、origin/skykid ほか）は仕様書の出典。削除しない
