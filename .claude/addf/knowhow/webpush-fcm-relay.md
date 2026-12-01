---
title: WebPush→FCM 中継（Cloudflare Workers）の実装知見
created: 2026-12-01
last_verified: 2026-12-01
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

## プロジェクトへの適用

- 中継の URL・デプロイ・secret 投入手順は `relay/wrangler.jsonc` と CLAUDE.repo.md 参照
- iOS 配送を解禁するとき: APNs Auth Key を Firebase に登録 → GoogleService-Info.plist 配置 →
  launcher.js の `getPlatform() !== 'android'` ガードを外す

## 注意点・制約

- 中継の購読 API は無認証公開（アプリの WebView オリジンからの呼び出しのため認証主体が無い）。
  有効な購読の作成には本物の FCM トークンが要り、削除には deleteToken が要る、という設計で守る
- 全購読の秘密鍵が KV に集中する。中継の権限は「通知ペイロードの可読」であり、
  アカウントトークンは持たない（シェル→Misskey 直登録のため）

## 参照

- relay/src/{webpush,fcm,index}.ts、relay/test/
- RFC 8291 / RFC 8188、FCM HTTP v1: https://firebase.google.com/docs/cloud-messaging/migrate-v1
