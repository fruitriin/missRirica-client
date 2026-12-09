---
name: webview-dev-mode
description: >-
  ネイティブ再ビルドなしでシェル（src/shell）の変更をシミュレータ・エミュレータ上のアプリで確認する開発モード。
  capacitor.config.json の server.url で WebView に dev サーバの URL を読ませる。
  シェルの CSS/JS を短いサイクルで直したいとき、シミュレータ・エミュレータでの見た目調整を繰り返すときに使う。
  リリース前には必ず解除する（fastlane beta がガードで検出する）。
---

# WebView 開発モード（server.url — Antigravity 版）

原本: `.claude/skills/webview-dev-mode/SKILL.md`（Antigravity のツール・サンドボックス向けに特化）。

Capacitor の `server.url`（公式のライブリロード用設定。本番使用不可）で、WebView に
内蔵の `public/` ではなく dev サーバの URL を読ませる。ネイティブ側を触らない変更なら
**xcodebuild / gradlew なしで** `npm run build:shell` → アプリ再起動だけで反映される。

## Antigravity 実行時の前提

- `node` / `npm`（mise 配下）、ローカルポートの待ち受け、`xcrun simctl` / `xcodebuild` / `adb` は
  標準サンドボックスではブロックされることがある。基本どおりサンドボックスで試し、ブロックされたコマンドのみ
  `BypassSandbox: true`（同じ `toolSummary`）で再実行する。
- dev サーバはシェル背景化（`&`）ではなく、`run_command` の **`IsDaemon: true`** で起動し、
  作業終了時に **`manage_task`（Action: `kill`）** で確実に停止する。
- Web のみの簡易確認であれば `browser` サブエージェントで `http://localhost:4780/?launcher` を開けるが、
  WKWebView / Android WebView 特有の挙動（ATS・セーフエリア・カスタムスキーム・ネイティブプラグイン連携）は
  必ずシミュレータまたはエミュレータで確認する（`mobile-sim-verify` スキル参照）。

## 入るとき

1. **dev サーバをデーモン起動する**（`run_command` に `IsDaemon: true`、必要なら `BypassSandbox: true`）:
   ```bash
   node script/dev-server.mjs 4780
   ```
   - ポート既定は `4780`。**`4747` は使わない**（magia serve が掴む）。
   - 起動後、疎通確認: `curl -sfI http://localhost:4780/` で `200 OK` を確認する。

2. **`capacitor.config.json` に `server` ブロックを足す**（`edit_file`）:
   ```json
   "server": { "url": "http://localhost:4780", "cleartext": true }
   ```

3. **反映してネイティブを一度だけビルドする**（config はアプリにバンドルされるため）:
   ```bash
   npm run sync
   ```
   - iOS の場合（`xcodebuild` はパイプせずログファイルへ書き出し、終了コードを確認。UDID 指定推奨）:
     ```bash
     touch ios/App/App/public
     xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'id=<UDID>' -derivedDataPath ios/App/build/sim-dev build > /tmp/missririca-ios-dev-build.log 2>&1; echo "exit=$?"
     ```
   - Android の場合:
     ```bash
     adb reverse tcp:4780 tcp:4780
     cd android && ANDROID_HOME=/Users/riin/Library/Android/sdk JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew assembleDebug
     ```

4. **以後の反復**:
   - `src/shell/` を編集 → `npm run build:shell` → アプリ再起動だけで反映される。
   - iOS 再起動: `xcrun simctl terminate <UDID> space.riinswork.missririca && xcrun simctl launch <UDID> space.riinswork.missririca`
   - Android 再起動: `adb shell am force-stop space.riinswork.missririca && adb shell am start -n space.riinswork.missririca/.MainActivity`
   - Misskey frontend 側を変えたときは `npm run build:frontend` も必要。

## 注意点

- **オリジンが `http://localhost:4780` に変わる**ため localStorage は内蔵モード
  （`capacitor://localhost` / `https://localhost` 等）と別物になる。アカウントはログインし直し。
- iOS シミュレータは Mac の `localhost` にそのまま届く。**Android エミュレータは
  `localhost` がエミュレータ自身**を指すので `adb reverse tcp:4780 tcp:4780` が必須。
- `npm run build:shell` は `www/` を作り直す（rm → copy）。配信中でも問題ないが、
  リロードのタイミングで一瞬 404 になることがある（再起動すればよい）。
- プッシュ購読・通知・OTA 切替の検証は内蔵モードで行う（オリジン違いで購読台帳やバンドル解決が別になるため）。
- **一時的な `server` ブロックを誤ってコミットしない**こと。

## 出るとき（作業終了・リリース前に必須）

1. `capacitor.config.json` から `server` ブロックを削除する（`git diff capacitor.config.json` で元に戻ったことを確認）。
2. `npm run sync` で ios / android の config に反映する。
3. `manage_task`（`Action: "kill"`）で `dev-server.mjs` のデーモンタスクを終了する。
4. Android を使っていた場合は必要に応じ `adb reverse --remove tcp:4780`。

解除し忘れても `bundle exec fastlane ios beta` が `ensure_no_dev_server_url` ガードで中断するが、
コミットや他セッションの検証を汚さないため必ずこの場で解除する。
