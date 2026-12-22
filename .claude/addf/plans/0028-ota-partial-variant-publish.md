# Plan 0028: 手元に全 variant が無くても、変わった variant だけで OTA を配る

## 実装状況: 未着手

owner_feedback: 待ち
feedback_ask: Sentry のソースマップを Debug ID の方式に切り替えるか（切り替えると全 variant のファイルが一度だけ変わり、端末は取り直しになる）
feedback_since: 2026-12-21

> 出典: オーナーの指示（2026-12-21）「クラウドビルドするにせよしないにせよ、手元に全部揃ってなくても variant 1 種類ずつ追加・更新できる仕組みは
> 実現するとデプロイの速度も上がって便利そうだから差分配信 Plan 起こして」。
> きっかけは同日のストレージ不足（空き 55GB）と、variant の対応をクラウド環境（Claude Code on the web）へ移せるかの検討。
> その検討では、OTA を組むのに全 variant の成果物（`frontends/` 3.8GB）が手元に要ることが、移せない理由として最も大きかった。

## 関連 Plan

- [Plan 0010: variant の定時更新（variant-watch）](0010-variant-telemetry-and-update-tickets.md) — この Plan の主な利用者。毎日の作り直しが、作った variant だけで配れるようになる
- [Plan 0017: 自前のライブアップデート](done/0017-self-hosted-live-update.md) — 更新サーバーと manifest の断片の仕組みの元
- [Plan 0022: OTA の差分と配信の作り直し](done/0022-ota-delta-and-delivery-redesign.md) — variant ごと・言語ごとの断片と安定チャンク名。この Plan は、その断片を次の版でそのまま参照する
- [Plan 0024: 版名を 2 段の番号にする](done/0024-shell-and-variant-versioning.md) — 採番（n・m）とフォーク・バージョンの更新ログ。差分で配っても同じ規則で番号を決める

## 目的

変わった variant の成果物だけが手元にあれば OTA を組んで配れるようにします。変わっていない variant は、直前の版がすでに R2 に置いたファイルと
manifest の断片をそのまま参照します。これで次の 3 つが得られます。

- 配信が速くなる（48 本の www を組み、全ファイルのハッシュを取る手間が、変わった variant のぶんだけになる）
- 手元の `frontends/`・`.ota/staging`・`.ota/sourcemaps` を常に全部持たなくてよくなる（ストレージの削減）
- 将来、variant のビルドを手元以外（クラウドなど）で行うときの前提ができる

## 現状の挙動

- `ota-publish.mjs publish` は `build-shell.mjs --out .ota/staging` で**全 variant 入りの www**（約 1.2GB）を組み、全ファイルのハッシュを取り、
  R2 に無いものだけを上げる。上げるのは差分だけだが、組むには全 variant の `frontends/<flavor>/`（48 本・3.8GB）が手元に要る
- `ririca-assets.json` の `variants`（version・clientEntry・css・langs・clientAssets・quirks）は、各 `frontends/<flavor>/` の `meta.json` と
  vite の `manifest.json` から作る。このファイルはシェルの断片に入り、端末は variant の起動にこれを使う
- 共通の素材（`client-assets/`）は、`misskey/` の各 `ririca-main-<flavor>` の git tree から合成し、`frontends/client-assets/` にキャッシュする。
  絵文字（twemoji・fluent-emoji）は `frontends/emoji-assets/` のキャッシュから入れる
- 版のメタデータの `variants[name]` は `{ part, files, bytes, version, commonPart, langParts }`。更新サーバーの版の一覧（`GET /admin/releases`）は
  そのうち `version` と `part` だけを `variantInfo` として返す。版を 1 件取る API は無い
- 更新サーバーは R2 のファイルも manifest の断片も消さない（`updater/src/` に削除の処理が無い。2026-12-21 に確かめた）。
  ファイルの名前は中身の sha256、断片の名前は断片の sha256 なので、前の版の断片は次の版でもそのまま使える
- ファイルは鍵（keyId）とセッションの AES 鍵で暗号化・署名している。鍵が同じなら、同じ平文は同じ暗号文・同じ署名になる
- `--sentry` は全 variant のソースマップを `.ota/sourcemaps/`（3.2GB）に作り、版名の release（`missririca@<版名>`）に上げる。
  Sentry はファイルの URL と release で突き合わせるので、版ごとに全 variant のマップを上げ直している
- variant-watch は `makeView` で `frontends/` の全 variant へのシンボリックリンクと作った variant を並べた場所を作り、そこから www を組む。
  配り終えたら作った variant を `frontends/` に入れる（`swapIntoFrontends`）

## 変更内容（項目・フェーズ）

### 項目 1: 版のメタデータに variant の起動情報を持たせ、版を 1 件取れるようにする（updater）

- **対象**: `updater/src/index.ts`・`updater/src/release.ts`・`updater/src/types.ts`・`script/ota-publish.mjs`
- `variants[name]` に `assets`（`ririca-assets.json` の variant の項目から quirks を除いたもの）を足して登録する
- `GET /admin/releases/<版名>` で版のメタデータを全部（断片の分け方・assets を含む）返す。管理 API のトークンが要る
- 版のメタデータに「組み方の版」（build-shell の variant の展開・書き換えの版。今の `flavorStamp` の `v: 3`）を記録する。
  組み方が変わったら、前の版の variant は引き継げない
- この項目より前に配った版には `assets` が無い。差分で配る最初の 1 回の前に、全量で 1 回配って種を作る

### 項目 2: build-shell に「手元に無い variant を前の版の情報で埋める」モードを足す

- **対象**: `script/build-shell.mjs`
- `--reuse-from <版のメタデータの JSON>` を足す。手元の `frontends/` に無い variant は、`ririca-assets.json` の `variants` に前の版の `assets` を入れ、
  `www/vite/<flavor>/` は作らない。quirks は今の `script/variant-rules.json` から付け直す（規則の変更を引き継いだ variant にも反映する）
- 既定の variant（`bundled-variants.json` の default）も手元に無くてよい
- 共通の素材（`client-assets/`）の作り方を決める。案は 2 つ
  - (a) 今のとおり `misskey/` の git tree から合成する。ビルドの成果物は要らないが、`misskey/` のオブジェクトと全 `ririca-main-*` の参照は要る
  - (b) 前の版のシェルの断片から `client-assets/`・`twemoji/`・`fluent-emoji/` の項目を引き継ぎ、新しい variant の素材だけを足す。`misskey/` が要らない
  - 推奨は (b)。手元以外でビルドするときにも使えるため。ただし素材はシェルの指紋の対象外なので、引き継ぎを誤っても採番では気付けない。
    テストで、全量で組んだ場合と項目の一覧が同じになることを確かめる

### 項目 3: ota-publish に差分の配信を足す

- **対象**: `script/ota-publish.mjs`（組み立ては関数に切り出して `script/lib/` に置く）
- `publish --reuse-previous`（とその対象を絞る `--only <a,b>`）を足す。基準は同じストアの版の、取り下げていない最新の版
  （`--base <版名>` で指定もできる）
  - 手元で組んだ variant は今までどおりハッシュを取り、署名して断片を作る
  - それ以外の variant は、基準の版の `variants[name]`（part・断片の分け方・version・assets）をそのまま写す
  - `catalog.variants`・フォーク・バージョンの更新ログ・採番（n・m）は、写したものを含めた全体で今までどおり決める
- 引き継がずに止める条件
  - 基準の版の keyId・セッションの鍵が今の鍵と違う（暗号文と署名が合わない）
  - 基準の版の「組み方の版」が今と違う、または基準の版に `assets` が無い
  - 基準の版が取り下げ済み
- variant を外す `--drop <name>` を足す（今は `frontends/` から消すと外れる。差分の配信ではそれが「引き継ぐ」になるため、明示する）
- `--native 2.0.6,2.0.5` のように複数のストアの版に出すときは、ストアの版ごとに基準の版を選ぶ

### 項目 4: Sentry のソースマップを、変わった variant のぶんだけ上げる

- **対象**: `script/upload-sourcemaps.mjs`・`script/ota-publish.mjs`・variant のビルド（`build-frontend-flavor.sh`・`collect-sourcemaps-step.fish`）・`src/shell-sentry/entry.js`
- 今は release と URL で突き合わせるので、引き継いだ variant のマップを新しい release に上げないと、その variant のスタックが読めなくなる。方式を決める
  - (a) **Debug ID の方式に切り替える**（推奨）。variant のビルドのときに JS へ Debug ID を入れ、マップは Debug ID で突き合わせる。release に依存しないので、
    variant を作ったときに 1 回上げればよい。ただし入れた時点で全 variant のファイルの中身が変わり、端末は一度だけ全部を取り直す
  - (b) release と URL の方式のまま、引き継いだ variant のマップを新しい release にも上げる。マップを手元に全部残すことになり、ストレージは減らない
- (a) にする場合、Sentry の Debug ID と `rewriteFrame` が書き換える URL（`app:///vite/<flavor>/...`）の関係、
  ストアのビルドの同梱分（`sync:store*` の `sourcemaps:store`）の扱いを先に調べる

### 項目 5: variant-watch を差分の配信に切り替える

- **対象**: `script/variant-watch/lib/pipeline.mjs`・`workspace.mjs`・`preflight.mjs`
- 作った variant だけで `publish --reuse-previous` を実行する。`makeView` で全 variant を並べる手順をやめる
- 配り終えた variant を `frontends/` に入れる手順は残すかどうかを決める（入れない場合、手元の `frontends/` はキャッシュの扱いになる）
- preflight のディスクの空きの下限（30GB）を見直す

### 項目 6: 手元の frontends/ をキャッシュとして扱う

- **対象**: 新規 `script/prune-frontends.mjs`（仮）・`CLAUDE.repo.md`
- 残すのは、同梱する variant（`script/bundled-variants.json`）・直近に作った variant・作業中の variant。それ以外は消してよいことにし、消す手順を用意する
- ストアのビルドは同梱の 3 本しか使わないので、影響しない

### 範囲外: 手元以外でのビルドとの受け渡し

変わった variant をクラウドなどで作り、手元は受け取って署名と配信だけをする形は、この Plan の上に乗せる別の Plan にします。
署名の鍵（`~/.keystores/missririca-ota/`）は手元に置いたままにする前提です。

## 影響範囲

- 更新サーバー（`updater/`）: 版のメタデータに項目を足し、管理 API を 1 本足す。端末向けの `/check`・`/manifest` の応答は変えない
- 端末（シェル）: 変更なし。`ririca-assets.json` の形は今と同じで、引き継いだ variant の項目も今と同じ中身になる
- 配信のスクリプト（`ota-publish.mjs`・`build-shell.mjs`）と variant-watch
- Sentry のソースマップの方式（項目 4 で (a) を選んだ場合は variant のビルドも）
- `CLAUDE.repo.md` の「ライブアップデート」「配信の手順」の記述

## テスト方針

- **組み立ての一致**: 同じ入力で全量と差分の両方の `--dry-run` を行い、`.ota/last-release.json` を比べる。引き継いだ variant の part・断片・assets・version が全量と一致し、
  変えた variant だけが違うこと。シェルの断片の項目の一覧（素材を含む）も一致すること
- **単体テスト**（node:test・vitest）: 差分の組み立て（写す・止める条件・`--drop`）、updater の `GET /admin/releases/<版名>` と `assets` の保存
- **手元の更新サーバー**（`--local`、wrangler dev）: 全量で 1 回配ったあと、variant 1 本だけを差分で配る。シミュレータで、引き継いだ variant と更新した variant の両方を開けること
- **本番**: `frontends/` に同梱の 3 本と更新する 1 本だけを置いた状態で、variant 1 本の更新を差分で配る。`/check` で新しい版が返り、実機で開けることを確かめる
- Sentry: 項目 4 の方式で、引き継いだ variant と更新した variant の両方の試験の例外が、元のファイルと行で読めること

## 破壊的変更の許容範囲

- 版のメタデータに項目を足すだけで、古い版はそのまま配信を続けられる
- 新しい形の版を登録する前に、新しい updater をデプロイしておく（`ota-publish` は古い updater を検出したら止める）
- 項目 4 で (a) を選んだ場合、全 variant のファイルの中身が一度だけ変わる。端末は使っている variant を一度取り直す

## 要オーナー確認

1. Sentry のソースマップを Debug ID の方式に切り替えるか（項目 4。推奨は切り替える。代償は全 variant の一度だけの取り直し）
2. 差分の配信を既定にするか、指定したときだけにするか（推奨: variant-watch は差分、手で出すときは `--reuse-previous` を付けたときだけ）
3. 全量で配り直す機会を決めるか（推奨: 組み方の版・鍵を変えたときはスクリプトが全量を求める。それ以外は全量を強制しない）

## 完了条件

- [ ] updater が版のメタデータに `assets` と組み方の版を保存し、`GET /admin/releases/<版名>` で返す（vitest）
- [ ] `build-shell --reuse-from` で、手元に無い variant を前の版の情報で埋めた www を組める
- [ ] 全量と差分の `--dry-run` で、引き継いだ variant の断片・assets とシェルの断片の項目の一覧が一致する（テストで確かめる）
- [ ] 鍵・組み方の版が違う、または取り下げ済みの基準では、差分の配信が止まる（テスト）
- [ ] 本番で、`frontends/` に同梱の 3 本と更新する 1 本だけがある状態から variant 1 本を差分で配り、`/check` と実機で確かめた <!-- human-judgment -->
- [ ] Sentry で、引き継いだ variant と更新した variant の両方のスタックが元のファイルと行で読める
- [ ] variant-watch が差分で配信する
- [ ] `CLAUDE.repo.md` のライブアップデートの節を更新した

## AI 実装時間見積もり

2〜3 セッション（Sentry の方式の調査を含む。Debug ID に切り替える場合は、variant の作り直しの時間が別にかかる）
