# Plan 0022: OTA の差分を小さくし、端末が取る量を減らす

## 実装状況: 一部着手（項目 4 の frontend のみビルド対応を先行導入済み。項目 1〜3 はオーナー方針確認待ち）

owner_feedback: 待ち
feedback_ask: どの項目から進めるか、項目2 の代わりに ja-KS を外すだけにするか
feedback_since: 2026-12-09

> 出典: 2026-12-09 のオーナー依頼「今のコードに最適化の余地があるか調べて」→「計画書に起こして」。
> 同じ日に別のセッションが [Plan 0020](0020-codebase-optimization.md) を起案・着手しており、調査の指摘の多く
> （Sentry の競合・Observer・バンドル化・sf2・scripts/・manifest.json・updater の KV・カスタムドメインと R2 の CDN・relay の並行化と 401 の送り直し・
> ota-publish の高速化・frontends/ の言語剪定）はそちらに入っている。この Plan は **Plan 0020 に入っていない残りだけ**を扱う。
> 数値はサブエージェントが www/・frontends/ をハッシュで比べた実測。

## 関連 Plan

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

### 項目3: fluent の絵文字を必要なときに取る

- **対象**: `script/build-shell.mjs`（絵文字の同梱）、`src/shell/`（画像の救済）
- fluent-emoji（25MB）を同梱・共通の断片から外し、絵文字のスタイルが fluent のときだけ取りに行くか、接続先から取る救済に任せる
- 確かめること: オフラインのときの見え方、救済のリクエストが多すぎてフリーズした前例（2026-12-02、knowhow capacitor-7-xcode27-pitfalls.md）を繰り返さないこと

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

- [ ] 項目1: fork の小さな変更で変わるファイルが数十件に収まることを実測する
- [ ] 項目2: 端末が使う言語の分だけを取ることを、シミュレータで確かめる
- [ ] 項目3: fluent を使わない端末が fluent-emoji を取らないことを確かめる
- [x] 項目4（先行実装）: `script/lib/build-checked-out-flavor.fish` を `pnpm build-pre && pnpm --filter ./packages/frontend... build` に切替済み（所要時間・ハッシュ一致の実測は次回 variant ビルド時に確認）
- [ ] OTA の配信と更新サーバーのデプロイ <!-- human-judgment -->

## AI 実装時間見積もり

項目ごとに 1 セッション前後（項目1 は 30 本への反映とビルドの待ちが長い）
