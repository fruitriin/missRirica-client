---
title: Misskey frontend の standalone 配信とローカル検証環境
created: 2026-07-21
last_verified: 2026-07-21
depends_on:
  - repo: misskey-dev/misskey (develop, b51d5ba0a0 時点)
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
  （`src/_boot_.ts` のもの）から機械的に組める。CSS は entry の `css` + imports を再帰収集
  （`HtmlTemplateService.collectViteAssetFiles` 相当）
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

## 注意点・制約

- `/sw.js` 登録（`utility/initialize-sw.ts`）だけが配信オリジンに漏れる（console error、実害なし）。
  U2 で SW 登録をスキップする
- `pages/auth.vue` / `pages/miauth.vue` は location 依存 — U3（ログイン導線）で要設計
- Capacitor WebView（`capacitor://localhost`）の Secure Context 挙動は未検証（Phase 1 持ち越し）

## 参照

- [Plan 0001 検証記録](../plans/0001-phase0-cross-origin-spike.md)
- [docs/ririca-diff-spec.md](../../../docs/ririca-diff-spec.md) の「検証事項(Phase 0)— 検証結果」
- misskey ソース: `packages/backend/src/server/web/HtmlTemplateService.ts`、
  `packages/backend/src/server/web/views/base.tsx`、`packages/frontend/src/accounts.ts`
