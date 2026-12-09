---
name: mobile-sim-verify
description: >-
  Antigravity から iOS シミュレータおよび Android エミュレータを操作して MissRirica の実動作・見た目を検証するランブック。
  ビルド（xcodebuild / gradlew）・起動・共有インテント（コールドスタート含む）・URL スキーマ・通知・ライト/ダーク切替・
  スクリーンショット撮影と read_file での目視確認・ログ取得を行うときに使う。
  ネイティブ変更、シェル変更、OTA 切替、variant 追加後の実機/シミュレータ確認で必ず使用する。
---

# iOS シミュレータ / Android エミュレータ検証（Antigravity 特化）

`.claude/addf/knowhow/capacitor-7-xcode27-pitfalls.md`・`.claude/addf/knowhow/android-emulator-adb-operations.md`・
`.claude/addf/guides/gui-test-setup.md`・`CLAUDE.repo.md` の知見を、Antigravity のツール
（`run_command` + `read_file` 画像目視）で安全かつ確実に回すための手順書。

## Antigravity 共通ルール

1. **サンドボックス切替**: `xcrun` / `xcodebuild` / `adb` / `emulator` / `gradlew` / `node` は標準サンドボックスで
   ブロックされることがある。ブロックされたら同じ `toolSummary` で `BypassSandbox: true` を付けて再実行する。
2. **スクリーンショットの保存先**: リポジトリを汚さないよう、現在の会話の scratch ディレクトリ
   （`<Artifact Directory Path>/scratch/`、または `/tmp/missririca-verify/`）に書き出し、
   **`read_file` で直接開いて視覚的に確認する**。
3. **ビルド結果の確認を誤魔化さない**: `xcodebuild` や `gradlew` をパイプ（`| tail` 等）に流すと
   失敗が `exit 0` に化ける。必ずログファイルにリダイレクトし、本体の終了コード（`exit=$?`）を確認する。
4. **未確認を隠さない**: 試せなかった項目（例: iOS 実機限定の NSE 通知拡張、実機カメラ・大容量動画圧縮など）は
   報告に「未確認」と明記する（`GEMINI.md` 準拠）。

---

## iOS シミュレータ検証

### 1. シミュレータの特定と起動

名前指定（`name=iPhone 17 Pro`）は複数ランタイムで解決失敗することがある。**必ず UDID を取る**。

```bash
xcrun simctl list devices available
```

起動していない場合はブートして Simulator.app を開く:

```bash
xcrun simctl boot <UDID>
open -a Simulator
```

### 2. ビルド（SPM 構成・DerivedData 分離）

`www/` を更新した直後は必ず `npm run sync`（またはストア同梱確認なら `npm run sync:store:ios`）を先に実行する
（**素の `npx cap sync` は禁止**）。

```bash
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination 'id=<UDID>' -derivedDataPath ios/App/build/sim-verify build > /tmp/missririca-ios-build.log 2>&1; echo "exit=$?"
```

- 失敗時は `/tmp/missririca-ios-build.log` の末尾を確認する。
- ビルド成果物パス: `ios/App/build/sim-verify/Build/Products/Debug-iphonesimulator/App.app`
- **注意**: `ios/App/build/` は肥大化しやすい（`ios/App/build/` は gitignore 済み）。不要になった一時 DerivedData は
  検証後に掃除してよい。

### 3. インストールと起動（WKWebView キャッシュ罠の回避）

`capacitor://` カスタムスキームで古い JS/CSS がキャッシュされることがある。挙動が変わらないときは一度
`uninstall` してから入れ直す。

```bash
xcrun simctl terminate <UDID> space.riinswork.missririca || true
xcrun simctl install <UDID> ios/App/build/sim-verify/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch <UDID> space.riinswork.missririca
```

### 4. スクリーンショット撮影 & 目視確認

Screen Recording 権限不要で確実な `simctl io screenshot` を使う:

```bash
xcrun simctl io <UDID> screenshot /tmp/missririca-verify/ios-home.png
```

続けて `read_file` で `/tmp/missririca-verify/ios-home.png` を読み込み、表示崩れ・セーフエリア・白画面・エラー表示がないか確認する。

### 5. よく使う検証コマンド（iOS）

| 検証項目 | コマンド |
|---|---|
| ライト / ダーク切替（Splash・テーマ帯確認） | `xcrun simctl ui <UDID> appearance dark` / `light` |
| URL スキーマ共有（`missririca://share`） | `xcrun simctl openurl <UDID> 'missririca://share?text=hello&url=https://example.com'` |
| プッシュ通知バナー（タップ遷移確認） | `xcrun simctl push <UDID> space.riinswork.missririca /tmp/missririca-verify/push.json` |
| アプリログの確認 | `xcrun simctl spawn <UDID> log show --last 2m --predicate 'process == "App"' --style compact` |
| App Group コンテナの場所 | `xcrun simctl get_app_container <UDID> space.riinswork.missririca groups` |

- **既知の制約（シミュレータでできないこと）**:
  - `NotificationService`（NSE）は `simctl push` では発火しない → 実機確認が必要。
  - Share Extension → 本体への自動遷移（responder chain）はシミュレータで不発（手動で本体に戻って確認）。
  - 合成タッチでの WebKit エッジスワイプは再現不可。

---

## Android エミュレータ検証

### 1. 環境変数と起動確認

SDK ルートと JDK は必ず以下を使う（Homebrew cask の cmdline-tools 直下は使わない）:
- `ANDROID_HOME=/Users/riin/Library/Android/sdk`
- `JAVA_HOME=/opt/homebrew/opt/openjdk@21`

接続中のエミュレータを確認:

```bash
/Users/riin/Library/Android/sdk/platform-tools/adb devices
```

未起動の場合、AVD 一覧を確認してデーモン起動（`run_command` で `IsDaemon: true`）:

```bash
/Users/riin/Library/Android/sdk/emulator/emulator -list-avds
/Users/riin/Library/Android/sdk/emulator/emulator -avd missririca-dev -no-audio
```

起動待ち:

```bash
/Users/riin/Library/Android/sdk/platform-tools/adb wait-for-device
/Users/riin/Library/Android/sdk/platform-tools/adb shell getprop sys.boot_completed
```

### 2. ビルドとインストール

`www/` 更新後は `npm run sync`（ストア同梱確認なら `npm run sync:store:android`）を先に実行する。

```bash
cd android && ANDROID_HOME=/Users/riin/Library/Android/sdk JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew assembleDebug > /tmp/missririca-android-build.log 2>&1; echo "exit=$?"
```

インストール（署名違いで `INSTALL_FAILED_UPDATE_INCOMPATIBLE` が出たら一度 `adb uninstall space.riinswork.missririca`）:

```bash
/Users/riin/Library/Android/sdk/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

### 3. 起動・コールドスタート共有・スクリーンショット

| 検証項目 | コマンド |
|---|---|
| 通常起動（`monkey` は使わない） | `adb shell am start -n space.riinswork.missririca/.MainActivity` |
| アプリ強制終了（コールドスタート準備） | `adb shell am force-stop space.riinswork.missririca` |
| テキスト共有（コールドスタート） | `adb shell am force-stop space.riinswork.missririca` の後、`adb shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "cold start share test" -n space.riinswork.missririca/.MainActivity` |
| URL スキーマ起動 | `adb shell am start -a android.intent.action.VIEW -d 'missririca://share?text=hello'` |
| スクリーンショット撮影 | `adb exec-out screencap -p > /tmp/missririca-verify/android-home.png` → `read_file` で確認 |
| 通知の中身確認（スクショより確実） | `adb shell dumpsys notification --noredact \| grep -E "pkg=\|android.title\|android.text"` |
| 直近ログ・例外確認 | `adb logcat -d -t 200 \| grep -iE "missririca\|Capacitor\|AndroidRuntime\|FATAL"` |

### 4. adb UI 操作の罠（`.claude/addf/knowhow/android-emulator-adb-operations.md` より）

- `adb shell input text "..."` は ASCII のみ（空白は `%s`、日本語不可）。直後に別イベントを送ると文字が切れるため
  1 秒待ってからスクリーンショットで確認する。
- ソフトキーボードが開いたまま `input swipe` すると Gboard のグライド入力が暴発する。
  スワイプ前に `adb shell input keyevent 4`（BACK）で閉じる。
- ローカル dev サーバへ繋ぐときは `adb reverse tcp:4780 tcp:4780`（dev1 なら `tcp:3080`）。

---

## 補助 GUI ツール（`.claude/addf/addfTools/`）

Simulator.app やエミュレータのウィンドウ枠ごと撮りたい・座標グリッドを重ねたい場合のみ、
`.claude/addf/addfTools/` の既存バイナリを複製せずにそのまま使える（macOS Screen Recording 権限が必要）:

- `.claude/addf/addfTools/window-info Simulator`
- `.claude/addf/addfTools/capture-window Simulator /tmp/missririca-verify/win.png`
- `.claude/addf/addfTools/annotate-grid /tmp/missririca-verify/win.png /tmp/missririca-verify/grid.png`
- `.claude/addf/addfTools/clip-image /tmp/missririca-verify/win.png /tmp/missririca-verify/clip.png --rect X,Y,W,H`

通常の画面確認は `simctl io screenshot` と `adb exec-out screencap` の方が権限不要で安定する。

---

## 検証完了後の報告フォーマット（`GEMINI.md` 準拠）

検証が終わったら、オーナー・Claude Code（レビュー担当）への報告に必ず以下を添える:

- **確認済み（シミュレータ / エミュレータ）**: 端末機種・OS 版・確認した経路（通常起動 / variant 起動 / 共有 / 通知 / ダークモード等）と結果
- **未確認**: 今回試せなかった経路（実機限定機能など）とその理由
- **後片付け**: 起動した dev サーバやエミュレータデーモンの停止状況、`capacitor.config.json` に一時変更が残っていないこと
