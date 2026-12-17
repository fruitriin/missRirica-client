---
title: WebPush→FCM 中継（Cloudflare Workers）の実装知見
created: 2026-12-01
last_verified: 2026-12-18
depends_on:
  - file: relay/
  - package: "web-push 3.6.7（Misskey が使う送信側）"
status: active
---

# WebPush→FCM 中継（Cloudflare Workers）の実装知見

Plan 0003 で実装した push 中継（`relay/`）で得た知見。

## 発見した知見

### RFC 8291 復号は WebCrypto だけで書ける・テストベクタで検証できる

- ECDH P-256 + HKDF-SHA256 + AES-128-GCM はすべて `crypto.subtle` にある。
  鍵導出の順序: `ecdh_secret` → IKM（salt=auth, info="WebPush: info"||0||ua_pub||as_pub）→
  CEK/NONCE（salt=メッセージ先頭 16B、info="Content-Encoding: aes128gcm"/"nonce"）
- **RFC 8291 Appendix A のテストベクタ**（平文 "When I grow up, I want to be a watermelon"）で
  ユニットテストすると実装誤りを一発で検出できる（`relay/test/webpush.test.ts`）
- 送信側（web-push 3.6.7 = Misskey と同一）との相互運用も実射で確認済み

### dev 環境（http URL）の Misskey は WebPush を送信できない

- web-push の `setVapidDetails` が subject に **https: か mailto: を要求**し、
  Misskey は subject に `config.url` を渡すため、http の開発インスタンスでは
  送信前に `Vapid subject is not an https: or mailto: URL` で失敗する
- 本番（https）では起きない。dev での経路検証は「送信側を web-push で自前実行」で代替する
- dev インスタンスの VAPID 鍵は `admin/update-meta`（enableServiceWorker /
  swPublicKey / swPrivateKey）で設定できる（P-256 ECDSA 鍵: 公開=非圧縮点 b64url、秘密=d）

### Workers・シェル側の罠

- **WebView からの fetch には CORS 必須**: シェル（https://localhost / capacitor://localhost）→
  Workers は常にクロスオリジン。OPTIONS（204 + Access-Control-Allow-\*）と
  各応答への `Access-Control-Allow-Origin` が無いと "Failed to fetch" になる
- **バンドラ無しのシェルでは `Capacitor.registerPlugin` は存在しない**。
  ネイティブ登録済みプラグインへは `window.Capacitor.Plugins.<Name>` でアクセスする
- Cloudflare は Python urllib の User-Agent をボット判定で弾くことがある（error 1010）。
  動作確認は curl / node fetch で行う
- FCM HTTP v1 の認証は service account JWT（RS256、scope=firebase.messaging）→
  OAuth2 トークン。トークンは isolate 内メモリにキャッシュで足りる（Workers の寿命前提）
- 購読失効は FCM の 404/UNREGISTERED で検知し、KV から消して以後 410 を返す
  （Misskey は 410 で購読を掃除する）

### Android エミュレータでの E2E

- google_apis イメージ（Play 版でなくても）の GMS で FCM トークン取得・通知受信ができる
- 通知の自動表示はアプリが**バックグラウンド**のときだけ（FCM notification メッセージの仕様）。
  フォアグラウンドでは表示されないので、確認時は HOME に退避してから送る

### sw/register は 2023-12 以降サードパーティトークンで呼べない（実機不通の根本原因）

- `sw/register` は GHSA-7pxq-6xx9-xpgm（2023-12-29、Critical）の修正で `secure: true` になった。
  判定は `isSecure = user != null && token == null`（ApiCallService.ts）で、
  **MiAuth・「設定→API」発行トークンはすべて AccessToken（token != null）なので 403**。
  通るのは Web クライアントのネイティブセッショントークン（user.token）だけ
- 実機 TestFlight 検証（2026-12-01）での症状: FCM トークン取得と中継への購読作成は成功し、
  直後の sw/register が 403 → シェルのクリーンアップが中継購読を削除（KV に TTL 付き墓石が残る）。
  シェルは「通知なしで続行」設計のため画面にエラーは出ない
- 他クライアントの対応方式（2026-12-01 Web 調査）:
  - Milktea（Android）・MissCat（iOS）: secure 追加**前**の時代に、サードパーティトークンで
    sw/register を直接叩き自前中継へ流す方式。現行サーバーでは成立しないはず（両者とも更新停止）
  - Kimis（iOS）: push 非対応。BGAppRefreshTask（最短15分）のポーリング + ローカル通知
  - Aria（iOS/Android）: 現行で唯一の突破。**公式 Web の Scratchpad で `Mk:api('sw/register', …)` を
    ユーザーに実行させる**（ネイティブセッションで呼ぶ）+ 作者ホストの web-push-proxy へ中継
  - 本家に開放提案あり: issue misskey-dev/misskey#18122 / PR #18123
    （`write:push-subscriptions` 権限新設で secure を外す。2026-12-01 時点未マージ）
- **MissRirica 1.x はこの問題に当たらなかった**: 埋め込んだ frontend に通常ログイン
  （username/password → signin）させており、$i.token がネイティブトークンだった
  （origin/main の mypatch.patch で確認。OneSignal + 自前エンドポイントに $i.token を送信）
- **2.0 での解決（Plan 0008 実装済み・2026-12-01）**: シェル自前のパスワードログインで
  ネイティブトークンを取得する。要点:
  - frontend 内ログインの取り込みは不成立: **signin-flow は応答の ACAO を自オリジン固定**
    （SigninApiService.ts:85 の明示実装。プロキシではなく本体）にしており、
    ブラウザ fetch では読めない
  - **CapacitorHttp（@capacitor/core 同梱のネイティブ HTTP）は CORS の外側**なので
    signin-flow を呼べる。`Capacitor.Plugins.CapacitorHttp` はブリッジ登録済み
    （iOS シミュレータ E2E で実証。応答の data は JSON オブジェクトまたは文字列で来る）
  - **sw/unregister は endpoint・auth・publickey の3点必須**（欠けると 400 Invalid param）。
    購読時に鍵を保存しておくこと
  - **シミュレータ E2E の読み方**: sw/register までは通るが、FCM がシミュレータの
    トークンを UNREGISTERED と返し、中継が購読を自動削除する（APNs 配送不可のため。
    KV に TTL 付き墓石が残っていたら配送段階まで進んだ証拠）。配送確認は実機で行う
  - dev での検証は `script/dev-login.mjs`（トークン値を出力しない設計）を使う
  - 将来: PR misskey-dev/misskey#18123（write:push-subscriptions）マージ後は
    MiAuth 経路でも購読可能になる見込み（ウォッチ）

### アカウント別の通知フィルタ・絵文字解決・文面スタイル（`relay/src/{filter,emoji,style,fcm}.ts`）

- **配送時フィルタ**: FCM の notification ペイロードは OS が直接表示するため、クライアント側ではなく relay の配送時に判定する。
  - 設定の正は relay の KV（`Subscription.filters` / `style`）。変更は `PATCH /subscriptions/:id`（削除と同じ `X-Delete-Token` で認証）。
  - `enabled: false` または `types` 外の通知種別は **Misskey へは成功応答を返しつつ FCM 送信をスキップ**する（Misskey 側の購読を壊さず、再オンで即復帰できる）。`readAllNotifications` 等の通知以外のイベントはフィルタ対象外。
- **リアクション絵文字とアバター画像**:
  - カスタム絵文字（`:name@.:` / `:name@host:`）は `{instanceUrl}/api/emoji?name=<name>` で URL を解決して KV に 1 日キャッシュ、Unicode 絵文字は twemoji PNG URL を組み立てる（失敗時は画像なしで続行）。
  - 相手ユーザーのいる通知は `body.user.avatarUrl` を使い、Android は FCM `notification.image`、iOS は NotificationService 拡張（添付画像 + `INSendMessageIntent` による通信通知アバター表示）で反映する。
- **文面スタイル（3 軸の玉突き対応表）**:
  - `style.title`（`'user'` / `'server'` / `'self'` / `'serverSelf'` / `'app'`）× `style.detail`（`'full'` / `'name'` / `'none'`）× `style.stripName`（表示名・リアクションから `:code:` を除去）で組み立てる（既定: `{ title: 'user', detail: 'full', stripName: false }`）。
  - `self` は「自分の名前 [サーバー名]」、`serverSelf` は「[サーバー名] 自分の名前」。`preferShortName: true` なら `/api/meta` の `shortName` を優先する。

  | `title` \ `detail` | `full` | `name` | `none` |
  |---|---|---|---|
  | `user`（タイトル = whoPhrase） | 本文 = noteText | 本文 = 空 | 本文 = 空 |
  | `server` / `self` / `serverSelf`（タイトル = サーバー名 / 自分+サーバー） | 本文 = whoPhrase + noteText | 本文 = whoPhrase | 本文 = 「新しい通知」 |
  | `app`（タイトル = MissRirica） | 本文 = whoPhrase + noteText | 本文 = whoPhrase | 本文 = 「新しい通知があります」 |

## プロジェクトへの適用

- 中継の URL・デプロイ・secret 投入手順は `relay/wrangler.jsonc` と CLAUDE.repo.md 参照
- iOS・Android とも本番配送稼働中（iOS は APNs Auth Key を Firebase 登録済み + NotificationService 拡張で画像・アバター対応）
- 文面変更時の確認は `cd relay && npm run preview:notify` の通知文面シミュレータを使う

## 注意点・制約

- 中継の購読 API は無認証公開（アプリの WebView オリジンからの呼び出しのため認証主体が無い）。
  有効な購読の作成には本物の FCM トークンが要り、削除には deleteToken が要る、という設計で守る
- 全購読の秘密鍵が KV に集中する。中継の権限は「通知ペイロードの可読」であり、
  アカウントトークンは持たない（シェル→Misskey 直登録のため）

## 参照

- relay/src/{webpush,fcm,index}.ts、relay/test/
- RFC 8291 / RFC 8188、FCM HTTP v1: https://firebase.google.com/docs/cloud-messaging/migrate-v1
