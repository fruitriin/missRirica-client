# Plan 0003: プッシュ通知 — FCM 中心の中継構成

## 実装状況: 完了（2026-12-01。Android E2E・iOS 実機配送まで全フェーズ実証）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし

最後まで残っていた iOS 実機での配送確認は、Plan 0007（TestFlight 配布）+
Plan 0008（パスワードログインによるネイティブトークン取得）を経て 2026-12-01 21:53 に
オーナー実機で受信確認済み。

> 出典: オーナー指示（2026-12-01、「FCM 中心で組む計画で組み直したい」）。
> 旧版は検討スタブ（中継方式 a/b/c を併記）。方式は **(a) WebPush→FCM 変換中継** に確定した。

## 関連 Plan

- [Plan 0002: Phase 1 — 土台の構築](0002-phase1-foundation.md) — 本 Plan の前提（シェルと `window.__ririca` 方針）。完了済み
- docs/ririca-diff-spec.md の U5（native-hooks + push）— 本 Plan はその push 側の実装計画
- [Plan 0005: Phase 2 — ストア規約対応・ログイン導線・マルチアカウント](0005-phase2-store-compliance-login-multiaccount.md) — 本 Plan はこれの完了後に着手（オーナー指示 2026-12-01）

## 目的

MissRirica 2.0 で Misskey の通知をネイティブプッシュとして受け取れるようにする。
配送は **FCM（Firebase Cloud Messaging）HTTP v1 に一本化**し、iOS へは FCM の APNs 連携で届ける。
OneSignal 等の SaaS は使わない（1.x の轍を踏まない: 停止済み heroku + OneSignal 構成の再発防止）。

## 現状の挙動

- 2.0 シェルにプッシュ通知は未実装。Misskey 本家は WebPush（ServiceWorker + `sw/register` API、
  ペイロードは RFC 8291 / aes128gcm 暗号化）で通知を配送するが、standalone 配信のシェルでは
  SW 登録をスキップしている（U2）ため WebPush を直接受ける手段がない
- v1.5 は OneSignal + 自前サーバー（heroku、停止済み）。v2 試作には Supabase Edge Function を
  push endpoint にする `sw/register` 呼び出しサンプルが残っている（`origin/v2-master:src/pages/index.vue`）
- riin-service は Mac 上の launchd 常駐（Bun + TS）のローカル webhook サーバーで、
  **公開 HTTPS を常時提供できない**。Misskey インスタンスから WebPush を受けるには
  公開された常時稼働エンドポイントが必要なので、中継はそのままでは載せられない

## アーキテクチャ（確定方針）

```
Misskey インスタンス ──(WebPush: aes128gcm 暗号化 POST)──▶ 中継サービス（公開 HTTPS）
    ▲  sw/register で購読登録                                │ 復号 → Misskey 通知 payload を
    │  (endpoint = 中継の購読別 URL,                          │ FCM メッセージに変換
    │   p256dh/auth = 中継が発行)                             ▼
MissRirica シェル ◀──(Android: FCM / iOS: FCM→APNs)── FCM HTTP v1 (OAuth2, service account)
```

- 購読フロー: シェルが FCM トークン取得 → 中継の購読 API に `{fcmToken, instanceUrl}` を登録 →
  中継が WebPush 鍵ペア（p256dh/auth）と購読別エンドポイント URL を発行 →
  シェルが Misskey の `sw/register` にそれを登録する
- **fork 差分は原則不要の見込み**: 購読はシェルが Misskey API を直接叩けば足りる
  （1.x / v2 試作と同じ経路）。アプリ内通知 UI との整合（既読同期等）で本家コードへの
  フックが必要になった時点で初めて `ririca/push-hooks` を起こす（U5 の縮小再解釈）
- アカウント・インスタンス切替（リロード方式）とは独立に、購読はシェルのネイティブ層で管理する

## 技術前提（2026-12-01 検索で裏取り）

- FCM のレガシー API（server key 方式）は 2024 年に停止済み。現行は **HTTP v1**
  （`POST https://fcm.googleapis.com/v1/projects/{project-id}/messages:send`、
  service account の OAuth2 アクセストークンで認証）
- iOS へ FCM で送るには、Apple Developer の **APNs Auth Key (.p8) を Firebase プロジェクトに
  アップロード**しておく必要がある
- シェル側プラグインは capawesome の `@capacitor-firebase/messaging`（v7 系が Capacitor 7 対応）が
  第一候補。公式 `@capacitor/push-notifications` は iOS で APNs トークンしか返さず、
  FCM トークンへの変換を自前で持つことになるため採らない
- 参照: [FCM HTTP v1 移行ガイド](https://firebase.google.com/docs/cloud-messaging/migrate-v1)、
  [FCM Apple 連携（APNs キー）](https://firebase.google.com/docs/cloud-messaging/ios/certs)、
  [@capacitor-firebase/messaging](https://www.npmjs.com/package/@capacitor-firebase/messaging)、
  [capawesome のプラグインドキュメント](https://capawesome.io/plugins/firebase/cloud-messaging/)

## 変更内容（フェーズ）

### フェーズ1: 中継サービスの最小実装

- **対象**: `relay/`（missRirica-client 内。Cloudflare Workers としてデプロイ）
- 購読 API: `POST /subscriptions` → WebPush 鍵ペア生成・購読別エンドポイント URL 発行・
  `{fcmToken, instanceUrl, 鍵}` を KV/DB に保存。削除 API も対で作る
- WebPush 受信: 購読別 URL への POST を aes128gcm で復号（WebCrypto: ECDH P-256 + HKDF + AES-GCM）し、
  Misskey の通知 payload（type: notification 等）を FCM HTTP v1 メッセージに変換して送信
- 購読の無効化処理: FCM が `UNREGISTERED` を返したら購読を削除し、以後の WebPush に 410 を返す
  （Misskey 側が購読を掃除できるように）
- ホスティング: **Cloudflare Workers + KV（オーナー決定 2026-12-01）**。無料枠で足り、
  WebCrypto（ECDH P-256 / HKDF / AES-GCM）が揃い、常時公開 HTTPS が標準。
  セットアップ手順・無料枠の詳細は public-site-hosting スキルを参照する

### フェーズ2: シェル統合

- **対象**: missRirica-client の `src/shell/`・iOS/Android ネイティブ設定
- `@capacitor-firebase/messaging` 導入、Firebase 設定ファイル（GoogleService-Info.plist /
  google-services.json）の配置（gitignore とサンプルの用意）
- ログイン成功後に購読フローを実行（FCM トークン取得 → 中継登録 → `sw/register`）。
  ランチャでの接続解除時は購読解除
- iOS: Push Notifications capability + APNs Auth Key の Firebase 登録

### フェーズ3: 通知の整形と導線

- Misskey 通知 payload → 通知タイトル・本文の整形（`relay/src/fcm.ts` の `buildNotification`。
  主要8種別 + フォールバック。ja のみ）
- 通知タップ → アプリ起動は **OS の既定動作に任せる**（FCM notification メッセージの標準挙動）。
  該当ノート・ユーザーへのディープリンクは U5 本体に送る

### フェーズ4: push-hooks の要否判断

- アプリ内通知画面との既読整合・重複抑止を確認し、fork 側フック（`ririca/push-hooks`）が
  必要かを判断する。不要なら U5 から push-hooks を外す形で diff-spec を更新する

## 影響範囲

- missRirica-client: シェル・ネイティブプロジェクト・build-shell（Firebase 設定ファイルの扱い）
- 中継サービス: `relay/`（missRirica-client 内）に配置し、wrangler でデプロイする
- misskey4ririca: フェーズ4で必要と判断された場合のみ `ririca/push-hooks` を新設
- docs/ririca-diff-spec.md U5: 本 Plan の確定内容（push は中継 + シェル、fork 差分は原則なし）を反映する

## テスト方針

- 中継サービス: WebPush 復号のユニットテスト（RFC 8291 のテストベクタ + 実インスタンスからの
  実データ）、FCM 送信はエミュレータ API（または dry-run）でモック
- E2E: orb-dev-server の dev 環境（他セッションの環境は使わず自前の枠を取る）に購読を登録し、
  ノート・リアクションで通知が届くことを確認。**iOS シミュレータは APNs を受信できない**ため、
  E2E は Android エミュレータを一次手段、iOS は実機で確認する
  （iOS の通知表示だけなら `xcrun simctl push` でペイロード注入の見た目確認は可能）

## 破壊的変更の許容範囲

なし（新機能。既存のシェル挙動・fork ブランチには触れない。フェーズ4で U5 の記述を変えるのは
ドキュメント上の再解釈で、コードの後方互換には影響しない）

## 準備作業の進め方（Firebase・APNs の鍵まわり）

オーナーに丸投げせず、Claude が主導で進める。**CLI でできることは CLI で、CLI が無い操作は
Claude in Chrome（オーナーのブラウザセッション）で進める**:

- CLI でできるもの（firebase-tools / gcloud。認証が切れていたらオーナーに通し直してもらう）:
  - Firebase プロジェクト作成（`firebase projects:create`）、iOS/Android アプリの登録
    （`firebase apps:create`）、設定ファイルの取得（`firebase apps:sdkconfig` →
    GoogleService-Info.plist / google-services.json）
  - service account の作成と鍵の発行（`gcloud iam service-accounts ...`）。
    発行した鍵は Cloudflare Workers の secret（`wrangler secret put`）に直接入れ、
    リポジトリにもチャットにも残さない
- CLI が無く Claude in Chrome で進めるもの:
  - APNs Auth Key (.p8) の発行（Apple Developer ポータル。ダウンロードは一度きりなので
    保管先をオーナーと決めてから発行する）
  - Firebase コンソールへの APNs キーのアップロード（Cloud Messaging 設定。公開 API なし）
- 課金・規約への同意など、アカウントの性質を変える操作はその都度オーナーに確認する

## 要オーナー確認

1. ~~中継サービスのホスティング先~~ → **Cloudflare Workers + KV に決定**（2026-12-01）。
   デプロイはオーナーの Cloudflare アカウント（wrangler の認証が切れていたら通し直してもらう）
2. ~~Firebase プロジェクトの作成と service account キーの発行~~ → **解決済み**（既存 `missririca`
   プロジェクトを流用。鍵は wrangler secret のみに保管）
3. ~~APNs Auth Key (.p8) の発行~~ → **解決済み**（2026-12-01）: Firebase の既存 APNs キー
   `SQVPH5G2MM` が dev/prod とも有効登録済みと確認でき、そのまま流用した。Chrome で新規発行した
   `XY3SD42596` は未使用のまま revoke・ローカルの .p8 も削除済み（2026-12-01、オーナー指示）。
   なお Q2 も実質決着: 既存 iOS App ID は小文字の `space.riinswork.missririca` で 2.0 の設定と一致
4. ~~通知の初期スコープ~~ → **決着**: 全種別を流し、主要8種別（メンション・返信・引用・リノート・
   リアクション・フォロー系）は整形、それ以外は汎用文言で表示する

## 完了条件

- [x] 中継サービスがデプロイされ、一連の経路が検証されている（復号は RFC 8291 テストベクタの
      ユニットテスト、経路は実購読 + Misskey と同一の web-push 3.6.7 での暗号化送信で確認。
      **dev 環境の Misskey 本体からの送信のみ、web-push が VAPID subject に https を要求するため
      実射不可** — 本番 https インスタンスでは発生しない制約と確認済み）
- [x] Android エミュレータで、実購読への送信が端末通知として表示される（docs/images/phase3-push-notification.png）
- [x] iOS 実機で同様に通知が表示される <!-- human-judgment -->
      （2026-12-01 21:53、オーナー実機で受信確認。TestFlight ビルド 2.0.0 (5)・misskey.systems。
      前提の購読登録は Plan 0008 のパスワードログイン（ネイティブトークン）で成立）
      （2026-12-01 時点で iOS 側の配線は完了: Firebase SDK + GoogleService-Info.plist、
      AppDelegate の APNs トークン転送、aps-environment entitlements、launcher の iOS 解禁。
      シミュレータでは FCM トークンが取れないため通知なしで続行する設計を回帰確認済み。
      実機確認は TestFlight 配布（Plan 0007）と合流して行う）
- [x] 購読解除（deleteToken 検証つき DELETE → 以後 410）が動作する。UNREGISTERED の実射は未実施（コードパスはダミートークンの 400 応答で近傍まで確認）
- [x] docs/ririca-diff-spec.md U5 が確定構成に更新されている（push-hooks 不要が確定、フェーズ4完了）

## AI 実装時間見積もり

2〜3セッション（フェーズ1〜3。フェーズ4は確認のみ）。
オーナー作業（Firebase / APNs / ホスティングのアカウント準備）が別途必要。
