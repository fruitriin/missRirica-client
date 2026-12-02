---
title: 通知が届かないときの切り分けと Sentry 組み込みの要点
created: 2026-12-02
last_verified: 2026-12-02
depends_on:
  - file: relay/src/index.ts
  - file: ios/App/NotificationService/NotificationService.swift
  - file: src/shell-sentry/entry.js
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

## プロジェクトへの適用
- 通知の不具合報告を受けたら、まず relay の tail と idevicesyslog を同時に取り、上の順で切り分ける
- 実機検証中はシミュレータや PC のブラウザで同じアカウントを開きっぱなしにしない

## 注意点・制約
- `devicectl device process launch` でアプリを前面に出すと、そのアプリ自身が通知を既読にして push が止まる
- 実機のデバッグビルドは aps-environment が development。入れ替えると FCM トークンが変わり、
  シェルが起動時に再購読する（起動しないと購読が古いまま）

## 参照
- misskey/packages/backend/src/core/NotificationService.ts（2 秒待ちと既読判定）
- misskey/packages/frontend/src/ui/_common_/common.vue、components/MkStreamingNotificationsTimeline.vue
