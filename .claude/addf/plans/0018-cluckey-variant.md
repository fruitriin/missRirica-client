# Plan 0018: Cluckey（mkkey.net・もこきー）への対応

## 実装状況: 項目 2・3 を実装・配信済み（2026-12-20 実装、12-20 以降の OTA で配信。実機のログイン・通知は未確認）。項目 1 は見送り

> 2026-12-04 起案時はオーナー判断で保留（「失敗のエラーログがたくさん溜まっていくようなら対応を考える」）。
> 2026-12-20 にオーナーの判断「CherryPick 対応したから Cluckey も対応してよさそう」で着手した。

> きっかけ: Sentry の MISSRIRICA-Q / J（「同梱されていないサーバーのバージョン: 2026.12.4+…」、server_host は mkkey.net）。
> 本家の新しい版ではなく、Cluckey 独自の版番号だった。
>
> 作り直しの頻度（2027-01-01 オーナー判断）: 定期では作り直さない。Sentry にエラー（版の不一致を含む）が上がってきたときに作り直す。
> 実機の確かめ: 2027-01-01 にオーナーが「他も大丈夫だと思う」とした。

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

- [ ] mkkey.net にパスワードでログインでき、通知が届く（シェルの古い /api/signin への切り替えは実装・単体テスト済み。
      Web の開発環境は mkkey.net の CORS〔/api/signin の ACAO は https://mkkey.net 固定〕で試せないので、実機で確かめる。通知は未確認）
- [x] Cluckey 用のフォークが MissRirica の中で起動し、Riricaメニューに戻れる（Web の開発環境の visitor で確認。ログイン後のアカウントメニューは未確認）
- [ ] Sentry の Cluckey 由来のエラーが減る（OTA の配信後に見る）

## 実施記録（2026-12-20）

### 調べ直したこと

- mkkey.net の /api/meta: version `2026.12.19+350c8c`、repositoryUrl は Calckey 本流の `https://codeberg.org/calckey/calckey`、
  enableRecaptcha true、basedMisskeyVersion なし。nodeinfo の software.name は `cluckey`
- ソースは emtkmkk/mkkey の develop（HEAD 350c8c65b4 が版と一致。AGPL-3.0）。版は「HEAD のコミットの日付（月日のゼロ埋めなし）+ SHA の先頭 6 文字」
  （packages/client/vite.config.ts）なので、もこきーがコミットするたびに版が変わる
- `/api/signin-flow` は 404（本文は JSON でない "Not Found"）。古い `/api/signin` は captcha を確かめない
  （Misskey でも signin-flow と signin の captcha は同じ 2024.10.0 で入った）。2 段階認証の確認コードが無いと、
  セキュリティキーのチャレンジ（200、i なし）か 403 `f27fd449-…`（キーが無い）を返す
- ビルド: ルートの packageManager は pnpm@8.4.0（lockfile v6）。`npx -y pnpm@8.15.9 install --frozen-lockfile --ignore-scripts --filter . --filter 'client...'`
  で入り、calckey-js（tsc）→ client（vite 4）の順でビルドできる。依存のインストールスクリプトは動かしていない。
  GitHub の git 依存が 3 つ（emtkmkk/mfm.js・emtkmkk/activate-power-mode・sampotts/plyr）。どれもビルド済みのファイルをコミットしていて、スクリプトなしで動く
- 画面は `#cluckey_app`（古い版は `#calckey_app`）に描く。素材は `/static-assets/`、絵文字は `/emoji/`、画像の中継は `/proxy/` をルート相対で使う
- 翻訳はサーバーの `/assets/locales/<言語>.<版>.json` から取る（init.ts の 2 か所）
- init.ts が iOS のホーム画面用スプラッシュのスクリプトを jsdelivr から読み込む（PWA でないとき）。style.scss は jsdelivr のフォント（hanamin）を読む
- mkkey.net のストリーミング（wss://mkkey.net/streaming）は、ログインしていないと mkkey.net 自身の Web でも 403 になる（MissRirica の問題ではない）

### やったこと

- 項目 2（シェル）: パスワードログインで signin-flow が 404（error.id なし）なら、同じ内容で古い `/api/signin` に送り直す
  （src/shell/signin-error.js の isSigninFlowMissing・interpretLegacySignin、launcher.js の handlePasswordSignin）。
  サーバー欄の下見で、Calckey 系のリポジトリ（codeberg.org/calckey・git.joinfirefish.org・github.com/emtkmkk/mkkey）か
  Misskey 2024.10 より前の版なら、captcha が有効でも確認コードを求めない（server-preview.js の metaUsesLegacySignin）。
  Cluckey の失敗の id（利用の一時停止・削除）も文言にした
- 項目 3（fork misskey4ririca）: `ririca-cluckey/standalone`（Calckey の packages/client 向けの改造。base-cluckey = mkkey/develop 350c8c65b4 の上に 5 コミット）と、
  それを積んだ `ririca-main-cluckey` を push。改造: instance_url メタ（U1）、`RIRICA_STANDALONE_BUILD=1` で出力を `built/_frontend_vite_`・`/vite/`・版を FRONTEND_VERSION に・.br を作らない、
  翻訳を `/vite/<言語>/locale.json` から、サインインのダイアログは Riricaメニューのログインを開く、アカウントの作成はサーバーの Web サイトを外部のブラウザで開く、
  アカウントメニューはシェルの台帳（Riricaメニューへ戻る・切り替え・追加）、ログアウトは Riricaメニューへ、通知の設定に「MissRirica の通知設定を開く」・Web プッシュの設定を隠す、
  ServiceWorker を登録しない、jsdelivr のスプラッシュのスクリプトを読まない、カスタム絵文字の `/emoji/` をサーバーの絶対 URL に、サーバー名が無ければドメイン名に
- 項目 3（このリポジトリ）: `script/build-calckey-flavor.mjs`（統合〔--integrate〕→ pnpm 8 で --frozen-lockfile --ignore-scripts → ビルド →
  loader/boot.js〔バックエンドの boot.js の /assets/ を /vite/ に〕・loader/style.css・同梱 3 言語の locale.json → frontends/cluckey）。
  flavors.json に `kind: "calckey"` の cluckey、build-all-flavors.sh はこの道具を呼び、variant-watch は「確認が必要」として見送る。
  variant-rules.json は repositoryRules（Calckey のリポジトリ + 日付 + SHA の版の両方が合うときだけ。本家の開発版 `2026.11.1+abcdef` を拾わないため版の規則にはしない）と labels。
  シェルは描画の検知に `#cluckey_app`・`#calckey_app`、画像の救済に `/static-assets/`・`/proxy/` を足した
- 確認: Web の開発環境（dev-server 4780 + Playwright、390×844）で mkkey.net を visitor で開き、Cluckey の画面が起動・「覗いてみる」のタイムラインのカスタム絵文字とリアクションが
  mkkey.net の Web と同じに出る・「ログイン」で Riricaメニューのログインが開く・「登録申請」でサーバーの Web サイトへの案内が出ることを確かめた
  （.playwright-mcp/variant-cluckey-visitor.png・-timeline.png・-signup.png・-login-to-ririca-menu.png、比較 -compare-web.png）

### 残り

- 実機（iOS・Android）で mkkey.net にパスワードでログインし、アカウントメニュー（Riricaメニューへ戻る・切り替え・追加）と通知の設定の導線を確かめる
- 通知: Calckey の `sw/register` と Web Push の形が push 中継（relay）で読めるかは未確認。届かなければ別の Plan にする
- OTA の配信（親のセッションが出す。版は 2.0.6+ota.2.0 の見込み。--dry-run で確認済み）。配信後、Sentry の mkkey.net の版の不一致が止まるかを見る
- 項目 1（Misskey 以外の実装として知らせる）は見送った。Cluckey は variant で対応し、ほかの Misskey 以外の実装は variant-watch の除外の一覧（ignore.json）で扱っている
- 画像以外の相対パスの素材（効果音〔/static-assets/sounds/〕・CSS の背景画像）はシェルの救済が届かない。目立つものが出たら fork で絶対 URL にする
- style.scss の jsdelivr のフォント（hanamin）は残している（スクリプトではないため）

### 運用で見込むこと

- もこきーは毎日のようにコミットし、そのたびに版（日付 + SHA）が変わるので、版の不一致の報告がすぐ溜まる。
  variant-watch は ririca/* の統合で作れないので、`kind: calckey` を「確認が必要」として見送る。作り直しは手で
  `node script/build-calckey-flavor.mjs cluckey --integrate`（misskey/ の作業ツリーで ririca-main-cluckey を mkkey/develop から作り直す）→ fork に push → OTA
- 作り直しのたびに pnpm 8 で依存を入れ直す。依存・ビルドの入口（package.json・lockfile・vite.config.ts）が変わったら、variant-watch の trust の考え方に沿って差分を見てから組む
- 作り直しの頻度（毎日追うか、まとめて追うか）はオーナーの判断が要る
