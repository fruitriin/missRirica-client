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
| [push-delivery-debugging-and-sentry.md](push-delivery-debugging-and-sentry.md) | 通知が届かないときの切り分け（relay tail・idevicesyslog・Misskey の 2 秒既読判定）と NSE・Sentry 組み込みの要点。APNs キーの環境の範囲・シミュレータの通知許可・秘密の値を出さない診断（wasurenainder から移植） | push, 既読, readNotification, idevicesyslog, wrangler tail, NSE, UNNotificationAttachment, WebP, INSendMessageIntent, PWA, Web Push, Sentry, @sentry/capacitor, esbuild, fingerprint, BadEnvironmentKeyInToken, APNs キー, simctl uninstall, content-available, 通知タップ, notificationActionPerformed, LaunchNotificationBuffer, ririca_open |
| [android-emulator-adb-operations.md](android-emulator-adb-operations.md) | Android エミュレータを adb で操作する（avdmanager の hw.keyboard=no・input text の途切れ・dumpsys notification での通知検証・Firebase CLI でできること。wasurenainder から移植） | Android, エミュレータ, AVD, adb, hw.keyboard, show_ime_with_hard_keyboard, input text, dumpsys notification, am start, google_apis_playstore, firebase-tools, apps:sdkconfig, SHA-1 |
| [macos-shell-pitfalls.md](macos-shell-pitfalls.md) | macOS のシェルの罠（zsh は引用符なしの変数を単語に分けない・bash 3.2 の日本語隣接 unbound variable・fastlane の sh は /bin/sh でプロセス置換不可） | zsh, 単語分割, "$@", glob, bash 3.2, /bin/bash, unbound variable, set -u, fastlane, sh, /bin/sh, プロセス置換, パイプ, 終了コード |
| [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) | Capacitor 7 の罠（SPM 小文字化バグ・UIScene 必須化・Package.swift 再生成・ATS・Android SDK ルートの不一致） | Capacitor, SPM, CocoaPods, pod シム, UIScene, SceneDelegate, deployment target, cap sync, swift-tools-version, ATS, localhost, Android SDK, avdmanager, sdkmanager, openjdk@21, adb reverse |
| [fastlane-testflight-ios-distribution.md](fastlane-testflight-ios-distribution.md) | fastlane による TestFlight 配布の知見（共有スキーム必須・agvtool 不使用の採番・export_xcargs 認証・aps-environment 検証・Ruby 4.0 動作）。「distributed」表示はグループ紐付けを保証しない・契約未同意エラーの反映遅れ・api_key_path の環境変数衝突（wasurenainder から移植） | fastlane, TestFlight, gym, pilot, export_method, app-store, ASC API キー, 自動署名, export_xcargs, agvtool, CURRENT_PROJECT_VERSION, aps-environment, codesign, entitlements, MARKETING_VERSION, bundler, vendor/bundle, Beta Group, groups, asc, required agreement, api_key_path |
| [review-during-concurrent-edits.md](review-during-concurrent-edits.md) | レビューエージェントの実行中に対象のファイルを書き換えない（結果が古くなり、どの状態に OK を出したか残らない。wasurenainder から移植） | レビュー, セキュリティレビュー, 並行編集, worktree, 監査の記録 |
| [capacitor-updater-self-hosted.md](capacitor-updater-self-hosted.md) | @capgo/capacitor-updater 9 の自前運用（manifest 方式の差分更新・next は裏に回ったときに切り替わる・ロールバック・builtinMinimum の版の比べ方・iOS は APFS 複製で Android は実コピー・空き容量チェックの手当て・署名と暗号化の形式と鍵の固定・端末ごとの manifest・getFailedUpdate・addListener の罠・配り先の CDN と Cache Rule・版名の形 ota.<n>.<m> と新旧の並び・シェルの指紋・Android の差分のキャッシュのバンドルごとの記録による刈り込み） | Capacitor Updater, capgo, OTA, ライブアップデート, manifest, ota-builtin-hashes.json, notifyAppReady, next, reset, appReadyTimeout, builtinMinimum, semver, APFS, clonefile, checkDiskSpace, publicKey, session_key, privateEncrypt, AES-128-CBC, patch-package, getFailedUpdate, autoDeletePrevious, R2, 内容アドレス, wrangler dev, ririca-cdn, Cache Rule, cf-cache-status, 版名, shell.hash, ota.<n>.<m>, capgo_downloads, RiricaCachePruner, ririca_cache_refs |
| [variant-watch-automation.md](variant-watch-automation.md) | variant の作り直しを無人で完走させる（misskey/ の git worktree で rerere を共有・RIRICA_FRONTENDS_DIR と view で本体の frontends/ に混ぜない・統合の入力待ちを終了コード 3 に・分類の要点・書き足すデータをテストに使わない） | variant-watch, Plan 0010, 版の不一致, git worktree, rerere, rr-cache, RIRICA_NONINTERACTIVE, RIRICA_TARGET_BRANCH, RIRICA_FRONTENDS_DIR, frontends.bak, 再開, 巻き戻し, 鍵, nodeinfo, repositoryRules, sameServerVersion |
