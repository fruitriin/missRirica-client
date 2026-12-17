# Plan 0001: Phase 0 — クロスオリジン接続の検証スパイク

## 実装状況: 完了（判定: **Go**。実装方針の確定のみオーナー判断待ち → Questions.md）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（Q1 は回答済み: fork の機能ブランチとして保持）

> 出典: オーナー指示（2026-07-17、MissRirica 2.0 リブート計画の Phase 0）

## 関連 Plan

- [Plan 0002: Phase 1 — 土台の構築](0002-phase1-foundation.md) — 本 Plan の検証結果が前提
- [Plan 0004: ADDF 本体へのコントリビューション2件](../0004-addf-upstream-contributions.md) — 本 Plan の品質ゲートで検出された主題外の発見を切り出したもの

## 目的

MissRirica 2.0 の成立条件である「本家 frontend を origin ≠ インスタンスで動かせるか」を
最小コストで実証し、Go/No-Go を判定する。

## 現状の挙動

本家 misskey/develop の frontend は `<meta property="instance_url">` から `host`/`url` を
導出するが、`apiUrl`/`wsOrigin` は `window.location.origin` 固定
（`packages/frontend-shared/js/config.ts:14-15`）。配信元と異なるインスタンスへの
接続は想定されていない。詳細は [docs/ririca-diff-spec.md](../../../../docs/ririca-diff-spec.md) の U1。

## 変更内容（項目・フェーズ）

### 項目1: 検証環境の準備

- **対象**: misskey4ririca の worktree（`ririca/instance-origin-decouple` 試作ブランチ）
- misskey/develop から frontend を単体ビルドし、静的サーバー（またはローカル vite）から配信する

### 項目2: 2行パッチ + メタ注入

- **対象**: `packages/frontend-shared/js/config.ts`
- `apiUrl` / `wsOrigin` を `address`（instance_url メタ）由来に変更
- 配信 HTML に `instance_url` メタを注入して任意インスタンスを指す

### 項目3: 実地検証（検証事項は diff-spec 末尾の Phase 0 リスト）

- クロスオリジン API 呼び出し（CORS・認証方式が bearer か body credential か）
- WebSocket ストリーミングのクロスオリジン接続
- トークンによるログイン → タイムライン表示まで到達するか
- 絵文字・アバター・メディアプロキシ・テーマ・locale など他の origin 前提の漏れを列挙

## 影響範囲

検証のみ。既存ブランチ・リポジトリへの恒久変更なし（試作ブランチは worktree 内）。

## テスト方針

ブラウザ（Playwright MCP 可）で実際にログイン→TL 表示を目視・スクリーンショット確認。
検証結果は本 Plan に追記し、判明した「origin 前提の漏れ」一覧を
docs/ririca-diff-spec.md に反映する。

## 破壊的変更の許容範囲

なし（読み取り検証のみ）

## 要オーナー確認

- CORS/WS が塞がれていた場合の代替方針（ネイティブ HTTP ブリッジ方式）への切替判断

## 完了条件

- [x] 任意インスタンスへのトークンログイン → ホームタイムライン表示が成功、または不成立の技術的根拠を特定
- [x] 検証結果（Go/No-Go と origin 前提の漏れ一覧）を docs/ririca-diff-spec.md に反映
- [ ] Go の場合: `ririca/instance-origin-decouple` の実装方針（upstream PR 化の可否含む）を確定 <!-- human-judgment --> → 提案を Questions.md に投下済み

## AI 実装時間見積もり

1〜2セッション

---

## 検証記録（2026-07-21 実施）

### 判定: **Go** 🎉

`instance_url` メタ注入 + config.ts の2行パッチだけで、別オリジン配信の frontend から
トークンログイン → ホームタイムライン表示 → ストリーミングのリアルタイム反映まで全て動作した。
詳細な結果一覧は [docs/ririca-diff-spec.md](../../../../docs/ririca-diff-spec.md) 末尾の
「検証事項（Phase 0）— 検証結果」を参照。

### 検証環境の構成

- fork worktree: `~/workspace/misskey-worktrees/misskey/worktrees/ririca-instance-origin-decouple`
  （ブランチ `ririca/instance-origin-decouple`、origin/develop=b51d5ba0a0 ベース、
  パッチコミット `4ed41b6420`）
- インスタンス: 同ソースの backend をネイティブ起動（:53000）。db/redis は docker
  （:55432/:56379、compose は scratchpad 使い捨て）。テストアカウント `ririca` を
  `/api/admin/accounts/create` で作成
- 配信: `built/_frontend_vite_` を `/vite/` にマウントし、backend の HTML テンプレート
  （`HtmlTemplateService.ts` + `views/base.tsx`）を模した index.html
  （instance_url メタ・CLIENT_ENTRY・LANGS・VERSION・loader/boot.js）を返す
  Node 静的サーバー（:55173）
- 検証: Playwright（Chromium、430×900）。STEP1 で未ログイン状態の visitor UI 表示を
  スクリーンショット確認（01-visitor.png）。その後トークンログインとして
  `localStorage['account'] = JSON.stringify({...me, token})` を注入してリロード
  （`frontend/src/accounts.ts` の `login()` と同じ経路 = シェルが行う方式そのもの）。
  TL 表示の証跡は 04-timeline-clear.png（オーナーへ送付済み）

### 主要な学び

1. **ビルドは Node ^22.22.2 が必要**（mise の 22.23.1 + corepack でクリア）
2. index.html は backend 生成のため standalone 配信には**自作 HTML が必要**。必要要素は
   instance_url メタ・エントリ CSS 群・`VERSION`/`CLIENT_ENTRY`/`LANGS` のインライン定数・
   `loader/boot.js`。エントリ解決は `built/_frontend_vite_/manifest.json` の
   `isEntry` チャンク（`collectViteAssetFiles` 相当）で機械的に組める → Phase 1 の
   統合スクリプト/シェルで再利用できる
3. boot.js は `/vite/${CLIENT_ENTRY.replace('scripts', lang)}` を**配信オリジン相対**で
   import する（言語別バンドル）。locale ファイルの追加配信は不要
4. 認証は body `i` / `Authorization: Bearer` 両対応。CORS はローカル・公開インスタンス
   （misskey.io / misskey.dev）とも `*`
5. 漏れは `/sw.js` 登録のみ（U2 で対応予定と整合）。`misskey_meta` インライン JSON が
   無くても frontend は API から自力で meta を取得する

### 残課題（Phase 1 以降へ）

- Capacitor WebView（`capacitor://localhost`）実機での Secure Context 確認
- ログイン導線（U3）: `pages/auth.vue` / `pages/miauth.vue` は location 依存のため
  MiAuth をシェル外ブラウザで行う設計が必要になる見込み
