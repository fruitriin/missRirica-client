---
title: Misskey frontend の standalone 配信とローカル検証環境
created: 2026-07-21
last_verified: 2026-12-03
depends_on:
  - repo: misskey-dev/misskey (develop, db7fd63d2a 時点で再検証)
status: active
---

# Misskey frontend の standalone 配信とローカル検証環境

Plan 0001（Phase 0 検証スパイク）で確立した、本家 frontend をインスタンスと別オリジンから
配信して動かす手順と、その検証環境の作り方。Phase 1 の統合スクリプト・シェル実装の下敷き。

## 発見した知見

### standalone 配信に必要なもの（index.html は backend 生成なので自作が必要）

- 本家は index.html を backend の `HtmlTemplateService.ts` + `views/base.tsx` で動的生成する。
  standalone 配信では同等物を自作する。必須要素:
  1. `<meta property="instance_url" content="<接続先インスタンス URL>">`
  2. エントリ CSS 群の `<link>`（解決方法は下記）
  3. インライン定数 `VERSION` / `CLIENT_ENTRY` / `LANGS`（`<script>` で定義）
  4. `/vite/loader/style.css` と `/vite/loader/boot.js`
- エントリ解決は `built/_frontend_vite_/manifest.json` の `isEntry` チャンク
  （`src/_boot_.ts` のもの）から機械的に組める。CSS は entry の `css` + imports を**推移的に**
  再帰収集する（`HtmlTemplateService.collectViteAssetFiles` 相当）。
  **直下の imports だけで止めると2段目以降の chunk の CSS が漏れる**（2026-12-02 に実害:
  build-shell.mjs が1段しか辿っておらず、通知トーストの MkNotification の CSS が欠けた。
  TL では他画面の遅延読み込みが偶然同じ CSS を読むので顕在化せず、/share のような軽い
  ページで素の HTML 表示として出た）。「ある画面でだけスタイルが無い」ときはまずここを疑う
- `boot.js` は `/vite/${CLIENT_ENTRY.replace('scripts', lang)}` を**配信オリジン相対**で
  動的 import する（言語別バンドル方式）。つまり配信サーバーは `built/_frontend_vite_` を
  `/vite/` パスにマウントすれば locale 含めて全アセットが揃う
- `misskey_meta` インライン JSON が HTML に無くても frontend は `/api/meta` から自力取得する
- `VERSION` は `built/meta.json`、`LANGS` は `built/_frontend_vite_/` の言語ディレクトリ一覧から得られる

### config.ts の 2行パッチ（U1 の本体）

- `packages/frontend-shared/js/config.ts` の `apiUrl` / `wsOrigin` を
  `window.location.origin` → `address.origin` に変えるだけ（`address` は instance_url メタ由来、
  メタ無しなら `window.location.href` フォールバックなので後方互換）
- これだけでトークンログイン → TL 表示 → WS ストリーミングまで動く（実証済み）。
  fork ブランチ `ririca/instance-origin-decouple` コミット `4ed41b6420`

### トークンログイン（シェル方式）

- `localStorage['account'] = JSON.stringify({...me, token})` を書いてリロードするだけ。
  `me` は `/api/i` を token で叩いて得る。`frontend/src/accounts.ts` の `login()` と同じ経路
- 認証は body の `i` と `Authorization: Bearer` の両対応（`ApiCallService.ts`）。
  CORS は API 全体が `access-control-allow-origin: *`（ただしリバプロで絞るインスタンスはありうる）

### ローカル検証環境の作り方

- ビルドには Node `^22.22.2` が必要。mise の別バージョン使用時は corepack を
  そのバージョンの bin に enable しないと pnpm が旧 node を掴み続ける
  （`corepack enable --install-directory <mise の bin>`）
- backend は同ソースからネイティブ起動が最速: `.config/default.yml`（gitignore 済み）に
  url/port/db/redis を書き、db+redis だけ docker（compose.local-db.yml をポート変えてコピー）、
  `pnpm migrate && pnpm start`
- 初期管理者は API で作れる: `POST /api/admin/accounts/create {username, password}` —
  アカウントゼロのときは認証不要で、レスポンスに `token` が入る
- ポート注意: 開発機では 3000/5432/6379 が他プロジェクトに使われがち。専用ポートを振る
  （このとき使ったのは 53000/55432/56379/55173）

## プロジェクトへの適用

- Phase 1 の統合スクリプト／Capacitor シェルで index.html 生成ロジックを再実装する際は
  上記「必須要素4点 + manifest 解決」をそのまま流用する
- アカウント切替 = instance_url メタと `localStorage['account']` を書き換えてリロード、が
  シェル側の実装方針として実証済みになった

## Phase 1 での再検証と更新（2026-12-01、develop db7fd63d2a）

- **Capacitor WebView（iOS シミュレータ、`capacitor://localhost`）で実証済み**:
  ランチャが instance_url メタ + 定数 + CSS + loader を動的に組み立てる方式で
  frontend がブートし、visitor 表示（misskey.io）とトークンログイン → ホーム TL →
  WS ストリーミングまで動いた（missRirica-client の `src/shell/launcher.js` が実装の正）
- **locale 同梱は fork パッチ不要になった**: 現 develop は locale をビルド時にインライン化し、
  言語別バンドル（`/vite/<lang>/...`）として配信オリジン相対で解決する。
  `frontend-shared/js/locale.ts` の fetch は dev 専用（ビルドで置換される）
- **SW 登録は fork ブランチ `ririca/standalone-frontend`（309247dd53）でガード済み**:
  `initialize-sw.ts` で「配信オリジン ≠ `url`（メタ由来）なら登録しない」4行。メタ無しでは挙動不変
- VERSION / CLIENT_ENTRY / LANGS はインライン定数でなくてもよい: boot.js 挿入前に
  `window.VERSION = ...` と代入すれば bare 参照が解決される（ランチャ方式で確認）
- **平文 HTTP のローカルインスタンスに繋ぐには ATS 例外が要る**
  （[capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) の ATS 節参照）

### orb-dev-server 環境へシミュレータ内アプリからログインする手順

MISTEMS の orb-dev-server スキル（mistems-main / claudeImplement worktree）で立てた
dev 環境は、シミュレータ内アプリの検証先としてそのまま使える:

1. `orb-dev.sh slots` で running の枠を探す（他セッションの環境は止めない）。無ければ `up --seed`
2. インスタンス URL は `http://devN.localhost:3080`。**`*.localhost` は macOS の
   システムリゾルバが 127.0.0.1 に解決する**ので、シミュレータの WKWebView からも届く
   （ブラウザの特別扱いに依存しない。`python3 -c "import socket; socket.getaddrinfo(...)"` で確認できる）
3. トークンは全環境で固定の `orbdevadmintoken`（admin）。`/api/i` に `{"i": "..."}` を
   POST すれば事前検証できる
4. 前提: アプリ側に ATS の localhost サブドメイン例外が入っていること（上記）

**Android エミュレータから繋ぐ場合**（iOS シミュレータと違いホストのネットワークを共有しない）:

1. google_apis イメージ（Play ストア版は root 不可）の AVD を `-writable-system` 付きで起動
2. `adb root && adb remount` → `/system/etc/hosts` に `127.0.0.1 dev1.localhost` を追記
   （Android は `*.localhost` をシステムで解決しない）
3. `adb reverse tcp:3080 tcp:3080` でエミュレータの 127.0.0.1:3080 をホストの Caddy へ
4. 平文 HTTP はアプリ側の `network_security_config.xml`（localhost + サブドメイン許可）が前提。
   Caddy は Host ヘッダの先頭ラベルでルーティングするため、URL は必ず `http://devN.localhost:3080`
   のまま使う（`10.0.2.2` ではルーティングされない）

## fork 機能ブランチの実装パターン（Phase 2 で確立）

- **standalone 判定の最小パターン**: 各ファイルで
  `import { url } from '@@/js/config.js';` + `const isStandaloneServing = url !== window.location.origin;`
  （`<script setup>` 内でもテンプレートから参照できる）。config.ts に手を入れないので
  ブランチ同士が衝突せず、メタ無し配信では自動的に false = 挙動不変。rebase 耐性 2行
- **シェル委譲のハブ**: `packages/frontend/src/utility/ririca-bridge.ts`（`ririca/token-signin` で新設）に
  `window.__ririca` の型と `openRiricaLauncher()` を集約。今後のシェル委譲フック
  （push 購読・テーマ連動など）はこのファイルに足す
- Vue ファイル編集時の罠: Read 表示上タブが半角スペースに見えて Edit の old_string 一致に失敗する
  ことがある。`od -c` で生バイトを確認する

## 注意点・制約

- **img の「エラー後に src 差し替え」救済は、Misskey 側に error ハンドラがあるコンポーネントには原理的に勝てない**（2026-12-02 に実害で確認）:
  シェルは `window` の capture で `<img>` の error を拾い、ルート相対パス（`/twemoji/` 等）を
  インスタンスの絶対 URL に差し替える救済を持つが、`MkCustomEmoji` は同じ error イベントで
  `errored = true` を立てて **`<img>` 自体を DOM から外す**（v-else-if 分岐）。差し替え後の
  読み込みは完了しても表示されず、仮想スクロールやストリーミング更新で再マウントされるたびに
  404 → 差し替え → 消滅を繰り返して「絵文字がちらつく」症状になる。
  恒久対処は fork 側で **最初から正しい URL を出す**こと: `MkCustomEmoji.vue` の url computed で
  `isCustomEmojiImagePath && instanceUrl !== location.origin` のときインスタンスのオリジンを前置
  （`ririca/standalone-frontend` 2b74328a2f。通常配信では恒等）。
  シェルの error 救済は「Misskey 側が error を処理しないタグ」（twemoji/fluent-emoji）専用の
  セーフティネットとして残す。新しいルート相対参照を見つけたら、まず対象コンポーネントに
  error ハンドラがあるかを確認してから救済方式を選ぶこと
- `pages/auth.vue` / `pages/miauth.vue` は location 依存 — U3（ログイン導線）で要設計
- `crypto.subtle` など Secure Context 起因の個別 API は網羅確認していない。
  U3 以降で露見したらここに追記する
- **シェルのアセット参照は絶対パス必須**（2026-12-02 に実害で確認）: frontend は history
  ルーティングなので、アプリ内で `/settings/...` 等へ遷移した状態から `location.reload()`
  （`__ririca.openLauncher` / `openNotificationSettings` が使う）すると、**深いパスで
  index.html が読み直される**。index.html の `./launcher.js` / `./launcher.css` や
  launcher.js の `./ririca-assets.json` のような相対参照は `/settings/launcher.js` に
  解決されて 404 になり、ランチャ自体が出ない・boot できないという壊れ方をする。
  シェルの静的参照はすべて `/` 始まりにすること（修正済み。新規参照を足すときも同様）。
  `script/dev-server.mjs` は拡張子なしパスを index.html にフォールバックして
  この構成を再現できる（SPA フォールバック、2026-12-02 追加）

## 参照

- [Plan 0001 検証記録](../plans/done/0001-phase0-cross-origin-spike.md)
- [docs/ririca-diff-spec.md](../../../docs/ririca-diff-spec.md) の「検証事項(Phase 0)— 検証結果」
- misskey ソース: `packages/backend/src/server/web/HtmlTemplateService.ts`、
  `packages/backend/src/server/web/views/base.tsx`、`packages/frontend/src/accounts.ts`

## 別オリジン配信の落とし穴: Cookie 付き fetch（2026-12-03 追記）

- io（MisskeyIO）の frontend は API を `credentials: 'include'`（と `X-Client-Transaction-Id`）で呼ぶ。
  misskey.io の CORS は `Access-Control-Allow-Origin: *` で `Allow-Credentials` を返さないため、
  別オリジン（`capacitor://localhost`）からは WebView が全 API 呼び出しを止め、boot.js が
  `SOMETHING_HAPPENED_IN_PROMISE`（中身は `TypeError: Load failed (misskey.io)`）で起動失敗する
- 対処はシェル側: launcher.js の fetch の包みで、別オリジン宛ての `credentials: 'include'` を
  `'omit'` に書き換える（Misskey の API はトークン認証なので Cookie 不要）。fork の変更は不要
- 原因は Sentry の起動エラー報告（describeFailure の深掘り記録）で特定した。boot.js の画面表示
  （toString / JSON.stringify）だけでは「Promise のエラー」としか分からない
- Playwright の Chromium は misskey.io の Cloudflare に弾かれ、Cookie の有無に関係なく通信できない。
  misskey.io 宛ての検証は実機で行う

## パスキーと通知は両立しない（2026-12-03 検討）

- 通知の登録（sw/register）は本人のログインのトークン（signin-flow）しか受け付けない。MiAuth・手動トークンは不可
- パスキーは発行元のドメインに結び付く。WebView（capacitor://localhost）では使えず、ネイティブ API も
  各サーバーの apple-app-site-association / assetlinks.json での宣言が要るので、任意のサーバーには現実的でない
- パスキーでのログイン自体は MiAuth（外部ブラウザ＝サーバー本来のドメイン）で可能。ただしトークンはアプリ用なので通知は使えない
- 両立には本家への提案（権限付きのアプリ用トークンで sw/register を許す）か、自分のサーバーへの変更が要る
