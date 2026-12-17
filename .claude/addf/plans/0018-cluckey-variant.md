# Plan 0018: Cluckey（mkkey.net・もこきー）への対応

## 実装状況: 保留（2026-12-04 起案。オーナー判断「Plan は起こしつつ対応はしない。失敗のエラーログがたくさん溜まっていくようなら対応を考える」）

> きっかけ: Sentry の MISSRIRICA-Q / J（「同梱されていないサーバーのバージョン: 2026.12.4+…」、server_host は mkkey.net）。
> 本家の新しい版ではなく、Cluckey 独自の版番号だった。

## 関連 Plan

- [Plan 0010: variant の作り直しの自動化](0010-variant-telemetry-and-update-tickets.md) — Cluckey は自動の作り直しの対象外（除外の一覧に入れる）。本 Plan に着手したら一覧から外す

## 着手する条件（見直しのきっかけ）

- Sentry で、Cluckey のサーバー（server_host が mkkey.net など、nodeinfo の software.name が `cluckey`）からの
  起動エラー・ログインの失敗・未捕捉のエラーが継続して溜まっていく
- または、もこきーの利用者・運営の方から MissRirica 対応の要望がある

## 調べたこと（2026-12-04）

- ソース: https://github.com/emtkmkk/mkkey （HEAD の 05cb07a が、mkkey.net の名乗る版 `2026.12.4+05cb07` の末尾と一致。活発に更新中）
- 土台: Calckey（Firefish の旧名）の 2023 年 5 月ごろ（package.json の version は `20230513`）。Misskey でいえば 13 系の時代
- 画面: `packages/client`（Vue 3.2・vite 4）。出力は `built/_client_dist_` で `/assets/app-<hash>.js` を `CLIENT_ENTRY` で読む。
  今の Misskey の `packages/frontend`・`/vite/` とは置き場所も出力先も違う
- 接続先: `packages/client/src/config.ts` が `location.href` から url / apiUrl / wsUrl を決める（Misskey と同じ形。U1 の 2 行の改造は同じ形で当たりそう）
- API: 441 個。タイムライン・通知・絵文字・`sw/register`・MiAuth はあるが、**`signin-flow` が無く古い `/api/signin` だけ**。
  `chat/messages/*` も無い。**今の MissRirica のパスワードログインは mkkey.net では必ず失敗する**（MiAuth なら入れるが通知は届かない）
- 今の MissRirica は、mkkey.net では本家 Misskey のバージョン 2026.11.1 を当てて動かしている（一部の機能が動かない可能性がある）

## 対応するなら（項目）

1. **非対応のサーバーとして知らせる**（軽い。単独でも先に入れてよい）: サーバー欄の下見で nodeinfo の software.name を見て、
   Misskey 系でなければ「Misskey ではないため、表示や一部の機能が正しく動かないことがある」と添える。
   版の不一致の警告と Sentry への報告も、Misskey 系でないサーバーでは出さない
2. **古いログインの入口への切り替え**（軽い〜中）: `signin-flow` が 404 のサーバーでは `/api/signin`（応答で token を直接返す。
   2 段階認証・captcha の渡し方は Calckey のコードで確かめる）に切り替える。パスワードログインと通知が使えるようになる
3. **Cluckey の variant**（重い。AI で 1〜2 セッション）:
   - U1（接続先をメタ情報から決める）を当てる
   - MissRirica の改造（Riricaメニューへの導線・ログインの委譲・ストアの要件・通知の設定への導線など）を 13 系のコードに合わせて書き直す
   - build-shell に Calckey 系の分岐（出力先 `_client_dist_`・`/assets/`・言語の扱い）を足し、variant の判定の表（script/variant-rules.json）に `cluckey` を足す
   - Cluckey は独自の変更が多く、更新のたびのコンフリクトの手間がほかの fork より大きい点を運用で見込む
   - ライブアップデート（Plan 0017）で配れる（新しい fork の対応も OTA で配る方針）

## 完了条件（着手したとき）

- [ ] mkkey.net にパスワードでログインでき、通知が届く
- [ ] Cluckey 用のフォークが MissRirica の中で起動し、Riricaメニューに戻れる
- [ ] Sentry の Cluckey 由来のエラーが減る
