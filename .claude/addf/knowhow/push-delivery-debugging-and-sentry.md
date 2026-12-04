---
title: 通知が届かないときの切り分けと Sentry 組み込みの要点
created: 2026-12-02
last_verified: 2026-12-04
depends_on:
  - file: relay/src/index.ts
  - file: ios/App/NotificationService/NotificationService.swift
  - file: src/shell-sentry/entry.js
  - file: relay/src/open.ts
  - file: ios/App/App/AppDelegate.swift
status: active
---

# 通知が届かないときの切り分けと Sentry 組み込みの要点

## 発見した知見

### 通知が届かないときは「Misskey → relay → APNs → NSE」のどこで止まったかを先に見る
- relay は配送ごとに `push <id>: type=... image=... sender=... fcm=ok|ng` を 1 行出す。
  `cd relay && npx wrangler tail --format pretty`（relay ディレクトリで実行しないと Worker 名が解決できない）
- 実機のログは `idevicesyslog -u <UDID>` で全件を取る。`-m` で絞ると拡張の os Logger の行が落ちる。
  受信は apsd の `receivedPushWithTopic space.riinswork.missririca`、NSE の結果は
  `Received replacement content ... attachments: N`
- **Misskey は通知作成から 2 秒後に未読のときだけ push する**（NotificationService.ts）。
  同じアカウントを表示中のクライアント（visible）や、その種別を除外した通知カラム／ウィジェットは
  届いた瞬間に readNotification を送って全既読にするので、push 自体が送られない。
  2026-12-02 は本番に繋いだ iOS シミュレータが前面にいて、メンションの push を全部止めていた。
  relay にも PWA（Web Push）にも何も来ないときはこれを疑う
- iPhone に同じ通知が 2 枚出るときは、もう 1 枚は PWA の Web Push（apsd の topic が
  `com.apple.SafariViewService`、文面は Misskey 本家の sw の「〜からのリプライ」）

### NSE（通知サービス拡張）
- 添付に使える画像は JPEG / PNG / GIF だけ。WebP は先頭フレームを PNG にする
  （UIImage → だめなら ImageIO）。通信通知のアバター（INImage）も PNG/JPEG にそろえる
- `simctl push` では NSE が呼ばれない。動作確認は実機のデバッグ直送で行う
- Misskey は push 本文を getNoteSummary に置き換え、添付があると末尾に「 (📎n)」を付ける

### Sentry（Plan 0013）
- シェルはバンドラ無しなので、SDK だけ build-shell が esbuild で `www/sentry.js` に束ね、
  オプトイン時だけ動的 import する。`@sentry/capacitor` の init は第 2 引数省略で @sentry/browser を使う
- `user: { ip_address: null }` とプロジェクト設定「Prevent Storing of IP Addresses」でも、
  Sentry が通信元 IP から推定する地域（市区町村）は残る。止めるには tunnel が要る
- バージョン不一致は fingerprint `['version-mismatch', serverVersion]` で版ごとに 1 issue
- **Misskey の boot は起動の終わりに `window.onerror` / `onunhandledrejection` を null にする**
  （boot/common.ts）。Sentry の既定の拾い方はこの 2 つへの代入なので、起動後の未捕捉エラーが
  黙って届かなくなる（SDK 初期化後に足されたリスナー内のエラーだけは BrowserApiErrors の包みで届くので、
  「たまに届く」ように見える）。entry.js で addEventListener による拾い直しを入れた（2026-12-03）
- variant のソースマップ（Plan 0013 項目 4、2026-12-03）: 配信する .js は vite の出力から
  locale inliner（言語別の文字列埋め込み）と build-shell の '/vite/' 書き換えの 2 段の編集を受け、
  圧縮された行の中で列がずれる。マップは作り直さず、編集の区間の並びから生成側の位置だけを写す
  （script/lib/sourcemap-shift.mjs）。locale inliner の編集位置は fork のコードを tsx で再実行して
  MagicString の chunk 連結リストから読む。再現した出力が実ファイルと一致しなければマップを作らない
- `@sentry/capacitor` 既定の RewriteFrames は http(s) の URL に `app://` を付けないので、Android・Web は
  `/vite/…`、iOS は `app:///vite/…` と形が割れる。同名の integration で置き換えてそろえる
- 新しい Sentry CLI の `sourcemap upload` は既定でデバッグ ID を .js に注入する（ファイルを書き換える）。
  配信物を変えたくないときは `--no-rewrite` + `--release` + `--url-prefix` で上げる。
  sources が `../../../packages/...` の相対のままでも、スタックにはその文字列とソースの抜粋が出る

### wasurenainder から移植した APNs・シミュレータの知見（2026-12-03。MissRirica では未検証）
- **APNs の認証キー（.p8）は環境ごとに効く範囲が決まっていることがある**。wasurenainder では
  同じキーで production に送ると `403 BadEnvironmentKeyInToken`、sandbox に送ると `400 BadDeviceToken`
  （＝認証は通った）と非対称になり、作り直したキーでは逆になった。Apple は 2025 年に
  Sandbox のみ / Production のみ / 両方 を選べるキーを導入しており、既存の両用キーも引き続き使える
  （下の参照）。MissRirica は FCM に APNs キーを登録して配送している。デバッグ直送（aps development＝sandbox）と
  TestFlight・App Store（production）の両方に届くには、キーが両方をカバーしている必要がある。
  キーを作り直すときは環境の選択を確かめる。「片方のビルドだけ届かない」ときはまずこれを疑う。
  切り分けは全部 0 のダミーのデバイストークンで両ホストに送り、403 か 400 かを見る（wasurenainder の手法）
- **シミュレータの通知許可が「許可しない」になっていると、通知は黙って捨てられる**（`simctl push` も
  ローカル通知も、デリゲートが一切呼ばれない）。許可状態はアプリの上書きインストールでは戻らず、
  `xcrun simctl uninstall booted space.riinswork.missririca` でだけリセットされる
- **`simctl push` は `content-available`（サイレント push）を届けられない**。UIBackgroundModes を
  正しく宣言していても、シミュレータ側が background_fetch の起動要求として拒否する。受信経路は実機で確かめる
- **秘密の値を出さずに形だけ確かめる**（relay の `FCM_SERVICE_ACCOUNT` や .p8 を疑うとき）:
  `echo "length=${#val}"`（長さだけ）と `case "$val" in "-----BEGIN PRIVATE KEY-----"*) echo yes;; *) echo no;; esac`
  （先頭・末尾の一致の真偽だけ）。ローカルの .p8 は `openssl ec -in <file> -noout -text` の成否で
  EC P-256 として読めるかを確かめられる（`-noout` を必ず付ける）。PEM のヘッダ・フッタが欠けた鍵は
  ライブラリによって「アルゴリズムが合わない」という分かりにくいエラーになる

## プロジェクトへの適用
- 通知の不具合報告を受けたら、まず relay の tail と idevicesyslog を同時に取り、上の順で切り分ける
- 実機検証中はシミュレータや PC のブラウザで同じアカウントを開きっぱなしにしない

### 通知のタップで受け取ったアカウントの画面を開く（2026-12-04）
- **iOS（Capacitor 9 の SwiftUI 起動）では、コールドスタートの通知タップが黙って失われる**。
  通知センターの delegate は「起動が終わるまで」に設定されている必要があるが、Capacitor の
  notificationRouter はブリッジ（SwiftUI の CapacitorView が作る）ができるまで delegate にならない。
  AppDelegate の didFinishLaunching で仮の delegate（LaunchNotificationBuffer）を置いて預かり、
  ViewController.capacitorDidLoad で `bridge.notificationRouter` に渡す。FirebaseMessaging は
  notificationActionPerformed を JS のリスナーが付くまで保持する（retainUntilConsumed）
- **保持されたタップは、JS がブートを始めたあとに届くことがある**。`location.href` で開き直すと
  進行中の bootApp の fetch が中断されて catch に落ち、使用中のアカウントを消してランチャに戻る。
  「開き直し中」の印（notificationRouting）を見て catch では何もしない
- **Android の @capacitor-firebase/messaging は、コールドスタートの通知タップを拾わない**
  （handleOnNewIntent しか見ない）。MainActivity で FCM の intent（extras に google.message_id）を
  missririca://notification の ACTION_VIEW に変換し、App プラグインの launchUrl / appUrlOpen に乗せる。
  google.message_id は外して、プラグイン側と二重にしない。履歴からの再起動
  （FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY）は変換しない
- relay は data に `ririca_sub`（購読 id）・`ririca_account`（台帳 id の形）・`ririca_open`（開く先）を載せる
  （relay/src/open.ts）。data.payload は JSON 文字列の中にエスケープされて入るので、大きさは
  エスケープ後で測る（APNs は通知全体で 4KB）
- シミュレータでの確かめ方: アプリを終了 → 設定アプリを前に出す → `simctl push` → 上のバナーをタップ。
  ホーム画面や通知センターでのタップは、注入したタッチがスワイプ扱いになって「開く」ボタンが出るだけのことがある

## 注意点・制約
- `devicectl device process launch` でアプリを前面に出すと、そのアプリ自身が通知を既読にして push が止まる
- 実機のデバッグビルドは aps-environment が development。入れ替えると FCM トークンが変わり、
  シェルが起動時に再購読する（起動しないと購読が古いまま）

## 参照
- misskey/packages/backend/src/core/NotificationService.ts（2 秒待ちと既読判定）
- misskey/packages/frontend/src/ui/_common_/common.vue、components/MkStreamingNotificationsTimeline.vue
- 出典（移植した節）: wasurenainder の `.claude/addf/knowhow/apns-key-environment-scope-mismatch.md`・
  `apns-signing-key-pem-armor-missing.md`・`ios-simulator-notification-action-automation-limits.md`
- APNs キーの環境の選択: https://developer.apple.com/news/?id=wy4tb0uo 、
  https://documentation.onesignal.com/docs/ios-p8-token-based-connection-to-apns
