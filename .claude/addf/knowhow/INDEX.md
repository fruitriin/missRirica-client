# Knowhow Index

> 自動生成。`/addf-knowhow-index reindex` で再生成できる。
> ⚠️ 2026-12-01: 二重見出しを手で解消した。ADDF/ 配下の多数のファイルが未掲載のため、
> 次の機会に `/addf-knowhow-index reindex` での再生成と結果の検証が必要（Feedback.md 参照）。

## Claude Code 設定・運用

| ファイル | 要約 | キーワード |
|---|---|---|
| [ADDF/claude-md-at-mention.md](ADDF/claude-md-at-mention.md) | CLAUDE.md の @FileName メンション展開の仕組みと使い分け | @展開, メンション, クオート, ネスト展開, CLAUDE.md, インライン展開, ファイル参照, ブートシーケンス |
| [ADDF/ignore-file-strategy.md](ADDF/ignore-file-strategy.md) | .gitignore / .claudeignore / .git/info/exclude の役割分けと運用戦略 | .gitignore, .claudeignore, .git/info/exclude, respectGitignore, settings.json, settings.local.json, Glob, Grep, ファイル除外 |

## プロジェクト固有（MissRirica）

| ファイル | 要約 | キーワード |
|---|---|---|
| [misskey-standalone-frontend.md](misskey-standalone-frontend.md) | Misskey frontend の standalone 配信（index.html 自作・manifest 解決・2行パッチ）とローカル検証環境。Phase 1 で Capacitor WebView 実証・orb-dev ログイン手順を追記 | standalone, instance_url, config.ts, apiUrl, wsOrigin, manifest.json, boot.js, CORS, トークンログイン, localStorage account, ローカルインスタンス, corepack, Phase 0, Capacitor WebView, orb-dev-server, devN.localhost, orbdevadmintoken |
| [webpush-fcm-relay.md](webpush-fcm-relay.md) | WebPush→FCM 中継（Workers）の実装知見（RFC 8291 復号・dev http の VAPID 制約・CORS・Capacitor.Plugins・エミュレータ E2E） | WebPush, RFC 8291, aes128gcm, HKDF, FCM, HTTP v1, service account, Cloudflare Workers, KV, CORS, VAPID, sw/register, 410, Capacitor.Plugins, google_apis |
| [push-delivery-debugging-and-sentry.md](push-delivery-debugging-and-sentry.md) | 通知が届かないときの切り分け（relay tail・idevicesyslog・Misskey の 2 秒既読判定）と NSE・Sentry 組み込みの要点 | push, 既読, readNotification, idevicesyslog, wrangler tail, NSE, UNNotificationAttachment, WebP, INSendMessageIntent, PWA, Web Push, Sentry, @sentry/capacitor, esbuild, fingerprint |
| [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) | Capacitor 7 の罠（SPM 小文字化バグ・UIScene 必須化・Package.swift 再生成・ATS・Android SDK ルートの不一致） | Capacitor, SPM, CocoaPods, pod シム, UIScene, SceneDelegate, deployment target, cap sync, swift-tools-version, ATS, localhost, Android SDK, avdmanager, sdkmanager, openjdk@21, adb reverse |
| [fastlane-testflight-ios-distribution.md](fastlane-testflight-ios-distribution.md) | fastlane による TestFlight 配布の知見（共有スキーム必須・agvtool 不使用の採番・export_xcargs 認証・aps-environment 検証・Ruby 4.0 動作） | fastlane, TestFlight, gym, pilot, export_method, app-store, ASC API キー, 自動署名, export_xcargs, agvtool, CURRENT_PROJECT_VERSION, aps-environment, codesign, entitlements, MARKETING_VERSION, bundler, vendor/bundle |
