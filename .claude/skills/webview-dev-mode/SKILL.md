---
name: webview-dev-mode
description: ネイティブ再ビルドなしでシェル（src/shell）の変更をアプリで確認する開発モード。capacitor.config.json の server.url で WebView に dev サーバの URL を読ませる。シェルの CSS/JS を短いサイクルで直したいとき、シミュレータ・エミュレータでの見た目調整を繰り返すときに使う。リリース前には必ず解除する（fastlane beta がガードで検出する）。
---

# WebView 開発モード（server.url）

Capacitor の `server.url`（公式のライブリロード用設定。本番使用不可）で、WebView に
内蔵の `public/` ではなく dev サーバの URL を読ませる。ネイティブ側を触らない変更なら
**xcodebuild / gradlew なしで** `npm run build:shell` → アプリ再起動だけで反映される。

## 入るとき

1. dev サーバを起動する（バックグラウンド）:
   ```bash
   node script/dev-server.mjs 4780
   ```
   ポート既定は 4780。**4747 は使わない**（magia serve が掴む）。`curl http://localhost:4780/` で 200 を確認する
2. `capacitor.config.json` に server ブロックを足す:
   ```json
   "server": { "url": "http://localhost:4780", "cleartext": true }
   ```
3. 反映してネイティブを**一度だけ**ビルドする（config はアプリにバンドルされるため）:
   ```bash
   npm run sync
   touch ios/App/App/public   # Xcode が public/ のコピーをスキップする対策（なくても config は反映される）
   xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=<機種名>' build
   ```
4. 以後の反復: `src/shell/` を編集 → `npm run build:shell` → アプリを再起動（launch し直し）するだけ。
   Misskey frontend 側を変えたときは `npm run build:frontend` も必要

## 注意点

- **オリジンが `http://localhost:4780` に変わる**ため localStorage は内蔵モード
  （capacitor://localhost 等）と別物になる。アカウントはログインし直し
- iOS シミュレータは Mac の localhost にそのまま届く。**Android エミュレータは
  localhost がエミュレータ自身**を指すので `adb reverse tcp:4780 tcp:4780` が必要
- `npm run build:shell` は www/ を作り直す（rm → copy）。配信中でも問題ないが、
  リロードのタイミングで一瞬 404 になることがある（再起動すればよい）
- プッシュ購読・通知の検証は内蔵モードで行う（オリジン違いで購読台帳が分かれるため）

## 出るとき（リリース前に必須）

1. `capacitor.config.json` から、足した `server` ブロックだけを削除する（`appendUserAgent` と、OTA の公開鍵などを持つ `plugins` は残す）
2. `npm run sync` で ios / android の config に反映する
3. dev サーバを止める

解除し忘れても `bundle exec fastlane ios beta` が `ensure_no_dev_server_url` ガードで
中断する（残したままだと ipa が dev サーバを読みに行き、起動しないビルドが配布されるため）。
