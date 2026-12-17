# Plan 0022: OTA の差分を小さくし、端末が取る量を減らす

## 実装状況: 項目 1・2 実装完了、項目 3 は現状維持でクローズ、項目 4 は検証オプトイン準備済み（2026-12-09。残: Opus レビュー・fork 30 本への展開＆OTA 配信はオーナーの次回 variant 再構築と合わせる）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: fork の安定したチャンク名（STABLE_CHUNKS）の全 variant への展開は Plan 0023 に引き継ぎ

owner_feedback: 済
feedback_ask: （決定済み: 項目 1 OK、項目 2 OK〔他 variant 使用言語の事前取得あり〕、項目 3 は共通領域 1 コピーのため現状維持）
feedback_since: 2026-12-09

> 出典: 2026-12-09 のオーナー依頼「今のコードに最適化の余地があるか調べて」→「計画書に起こして」。
> 同じ日に別のセッションが [Plan 0020](0020-codebase-optimization.md) を起案・着手しており、調査の指摘の多く
> （Sentry の競合・Observer・バンドル化・sf2・scripts/・manifest.json・updater の KV・カスタムドメインと R2 の CDN・relay の並行化と 401 の送り直し・
> ota-publish の高速化・frontends/ の言語剪定）はそちらに入っている。この Plan は **Plan 0020 に入っていない残りだけ**を扱う。
> 数値はサブエージェントが www/・frontends/ をハッシュで比べた実測。

## 関連 Plan

- [Plan 0023: ririca の機能ブランチをまとめ直す](../0023-squash-ririca-feature-branches.md) — 全 variant の作り直しを伴う。作り直しの時期を合わせられる
- [Plan 0020: 非 Misskey コード全体の最適化](0020-codebase-optimization.md) — 同じ時期の最適化。CDN・KV・ファイルの除外はそちら。この Plan は Plan 0020 の Phase 1-A（scripts/・sf2 の除外）と Phase 3（CDN）のあとに進めると効果を測りやすい
- [Plan 0017: ライブアップデートの自前運用](0017-self-hosted-live-update.md) — 更新サーバーと端末の取得の仕組み
- [Plan 0019: 同梱に無い fork を初回ログインで取る](0019-first-login-fork-via-ota.md) — 取得中の「準備・取得 NN%」の表示（項目2 で使う）

## 目的

fork の小さな変更で OTA の差分がほぼ全ファイルになる状態をなくし、端末が取る量を使う言語・使う絵文字の分だけに絞る。

## 現状の挙動

- 2026-12-08 の OTA（2.0.3 向け）は、fork の小さな変更で全 variant のハッシュが変わり、34,244 件・341.8MB になった
- 原因（実測）: rollup の `[hash:8]` には import 先のファイル名も入る。ja-JP の 476 チャンクのうち 359 件が同じ 1 本の共有チャンクを
  import しており、そこが変わるとほぼ全チャンクの名前と中身が連鎖して変わる。2026.11.1 の 12-03 版と 12-07 版では 7,541 件中 739 件しか一致しなかった。
  ビルドは決定的（名前が同じなら中身も一致）で、`/vite/` の書き換えも原因ではない
- 名前の頭の localesHash が variant ごとに違うので、中身が同じモジュールでも variant をまたいで共有できない
- 端末は variant ごとに 3 言語（ja-JP・en-US・ja-KS）すべてを取る。1 本の実質は 16.8MB・1,601 件で、ja-JP だけなら 8.3MB・769 件
- twemoji 18MB と fluent-emoji 25MB（計 7,154 件）を全員に配っている。fluent は絵文字のスタイルを fluent にした人しか使わない
- variant のビルドは `pnpm build`（`pnpm -r build`）で backend までビルドし、locale も 34 言語分を書き出している（推測を含む）

## 変更内容（項目）

### 項目1: チャンク名を連鎖しない形にする（fork）

- **対象**: misskey4ririca の `packages/frontend/vite.config.ts`（195〜197 行付近の output の名前の設定）。`ririca/standalone-frontend` に汎用の口として足す
- 環境変数で切り替える（FRONTEND_SOURCEMAP と同じ形。未設定なら本家と同じ）。名前を、チャンクに含まれる moduleIds と中身のハッシュから作る形に変え、
  localesHash の接頭辞も外す
- 確かめること:
  - 名前に中身のハッシュが残り、同じ URL で中身が変わらないこと（WKWebView のキャッシュで古い中身が残った前例がある）
  - 30 本の variant に cherry-pick したときのコンフリクト（rerere に記録）
  - fork の小さな変更を入れて 2 回ビルドし、変わるファイルが数十件に収まること
- 最初の 1 回は全ファイルが変わる OTA になる

### 項目2: 言語ごとに配る

- **対象**: `script/ota-publish.mjs`（断片の分け方）、`updater/src/`（manifest）、`src/shell/live-update.js`（取得する断片の選び方）
- 断片を「variant の言語共通分」と「variant × 言語」に分け、端末は使う言語の分だけ取る（3 言語のうち 193/476 ファイルは中身が同じ）
- 言語を切り替えたときは、その言語の分を取りに行く（Plan 0019 の進み具合の表示を使う）。取れないときは手元にある言語で開く
- 簡単な代わり: 同梱・配信する言語から ja-KS を外す（オーナー判断）
- シェルの新機能なのでストア経由で出す。古いシェル（2.0.2・2.0.3）が今の manifest を読めるよう、更新サーバーは両方の形を返す

### 項目3: fluent の絵文字を必要なときに取る（現状維持でクローズ）

- **オーナー判断（2026-12-09）**: `www/fluent-emoji/` は variant ごとに重複せず全クライアント共通の領域に 1 コピーだけ置かれており、Capacitor 同梱なら通信も発生しないため、外さず現状維持とする。

### 項目4: variant のビルドを短くする

- **対象**: `script/build-frontend-flavor.sh`・`build-flavor-only.sh`・`build-all-flavors.sh`
- `pnpm build-pre` と `pnpm --filter frontend... build` で、frontend とその依存だけをビルドできるか確かめる（backend のビルドを省く）
- locale の書き出しを同梱の 3 言語に絞る口があるか調べる（fork に足すなら汎用の環境変数で）
- 所要時間を 1 本の variant で前後比較する

## 影響範囲

- 項目1: fork の 30 本の統合ブランチ。OTA の差分の大きさが変わる
- 項目2: シェル・更新サーバー・配信スクリプト（ストア経由）
- 項目3: シェルと配布物
- 項目4: 手元のビルドスクリプトだけ

## テスト方針

- 項目1: 変わるファイルの数を前後で比べる。iOS シミュレータで variant の起動と、更新の前後で古い中身が残らないことを確かめる
- 項目2: `cd updater && npm test` と `npm test` に断片の分け方のテストを足す。手元の updater（`npm run dev`）とシミュレータで、言語の切り替えと取得を確かめる
- 項目3: シミュレータで絵文字のスタイルを fluent にして表示を確かめる。オフラインでも確かめる
- 項目4: ビルドの成果物が今と同じ（ハッシュで比べる）で、時間が短くなること

## 破壊的変更の許容範囲

- 更新サーバーの API は、前に出したシェル（2.0.2・2.0.3 の同梱と OTA）が読める形を残す
- 項目1 の切り替えの版では、OTA が全ファイルの取り直しになることを許容する

## 要オーナー確認

- どの項目から進めるか（効果の大きい順: 項目1 → 項目2 → 項目3 → 項目4）
- 項目2 の代わりに ja-KS を外すだけにするか
- Plan 0020 の Phase 1-A・3 のあとに着手する順でよいか

## 完了条件

- [x] 項目1: `misskey4ririca`（`ririca/standalone-frontend` `56fff6a193` + `c48fd719d4`、未 push）に `FRONTEND_STABLE_CHUNKS=1` を追加し、`MkPostForm.vue` 1 行変更の A/B 実測で差分 **349 ファイル（3,788 KB）→ 1 ファイル（681 KB、−99.7% / −82.0%）** を確認（注: `node_modules/.pnpm/vue@x.y.z/...` 等を含むチャンクは依存パッケージの版が上がると名前が変わる）。安全対策として `release/2.0.4`（`8a66e79` + `0470d56`）に版・OTA 切替時の WebView HTTP キャッシュ掃除（iOS `ViewController.swift` / Android `MainActivity.java`）を実装し、**iPhone 17 Pro シミュレータ（iOS 26.5）実アプリで陽性対照付きの同一プロセス内メモリキャッシュ消去＆25 秒後ロールバック非発生を実証済み**（Android エミュレータは未検証）
- [x] 項目2: `updater/`・`script/ota-publish.mjs`（`2.0` `7c14212` + `dcd75b9`・本番 `missririca-updater` Version ID `2d1cbab2-ac89-4bfd-8cd6-eee8df684fde` デプロイ済み、`2026.11.1` で 19.1 MB → `ja-JP` のみ 7.7 MB）および `release/2.0.4` シェル（`c053c93` + `0470d56`、`lang-delivery.js` で他サーバー／variant の使用言語を自動事前取得・オンデマンド取得＋希望言語保留付きフォールバック）を実装・全テスト通過
- [x] 項目3: オーナー判断により現状維持でクローズ（全クライアント共通領域に 1 コピーのみのため同梱維持）
- [ ] 項目4: `RIRICA_FRONTEND_ONLY_BUILD=1` でのビルド成果物が従来と一致し時間が短くなることを io・2026.3.2・mewl・signalsky・juice で実測してから既定化
- [ ] fork `ririca/standalone-frontend` push・30 variant 再構築および 2.0.4 向け OTA 配信（注: 2.0.2/2.0.3 には WebView キャッシュ掃除が入っていないため、`FRONTEND_STABLE_CHUNKS=1` の OTA は `release/2.0.4` 以降向けとする。Android 向けに出す前に Android エミュレータでも `no-cache` メモリキャッシュ挙動を確認する。また `download_url` は公開時点で `ririca-cdn.riinswork.space` に固定されるため、`workers.dev` フォールバックの対象は `/check` と `/manifest` のみ） <!-- human-judgment -->

## 一次実測ログ（2026-12-09）

- **項目 1（`misskey` `ririca-main-2025.12.2`、`MkPostForm.vue` 1 行変更、全 394 チャンク）**:
  - `FRONTEND_STABLE_CHUNKS=1`: build 1 = 13.0s / build 2 = 13.1s、`sameNameAndHash: 393, sameNameDiffHash: 1, added: 0, removed: 0, changedFiles: 1, changedKB: 680.5`
  - Baseline OFF: build 1 = 12.8s / build 2 = 12.6s、`sameNameAndHash: 45, sameNameDiffHash: 0, added: 349, removed: 349, changedFiles: 349, changedKB: 3788.2`
- **項目 1 iOS 実証（iPhone 17 Pro シミュレータ・iOS 26.5・`release/2.0.4` `0470d56`・実 Misskey アプリ `2026.10.1/ja-JP/sQ48aJMKG-CrhBPc1j.js`）**:
  - Step 0 (`auN0wXLFQ7`, `status: success`): `REAL-B1-OLD` 読込
  - Step 1（陽性対照: ディスクを `REAL-B1-MUTATED-ON-DISK` に書換 → `location.reload()`）: メモリキャッシュ残留により古い `REAL-B1-OLD` が返ることを再現
  - Step 2（同一プロセス内 `CapacitorUpdater.set({ id: 'testB20001' })`・同一 URL）: `ViewController.swift` の `removeData([.diskCache, .memoryCache])` + `reloadFromOrigin()` により新しい `REAL-B2-NEW`（青バナー）を単一マウントで読込（`status: pending`）
  - Step 3（切替 25 秒後・20 秒 `appReadyTimeout` 超過後）: `bundleId: testB20001`, `status: success`, `marker: REAL-B2-NEW`、ログイン状態・タイムライン維持、ロールバックなし
- **項目 2（`node script/ota-publish.mjs publish --local --plain --dry-run --variants 2026.11.1,juice,square`）**:
  - `2026.11.1`: 1,720 ファイル・19.1 MB（`ja-JP` のみ 7.7 MB / 言語: `en-US,ja-JP,ja-KS`）
  - `juice`: 2,001 ファイル・55.7 MB（`ja-JP` のみ 41.6 MB、うち `GeneralUser-GS.sf2` 32.3 MB 込み）
  - `square`: 794 ファイル・8.6 MB（`ja-JP` のみ 8.2 MB）

## AI 実装時間見積もり

項目ごとに 1 セッション前後（項目1 は 30 本への反映とビルドの待ちが長い）
