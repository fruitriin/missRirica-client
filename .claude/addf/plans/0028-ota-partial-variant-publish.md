# Plan 0028: 手元に全 variant が無くても、変わった variant だけで OTA を配る

## 実装状況: 本番投入済み（2026-12-28 23 時台。updater をデプロイ → 全 variant〔cluckey を除く 47 本〕に Debug ID を入れて全量の配信 `2.0.6+ota.5.3`〔Sentry に Debug ID のマップを上げた〕→ variant-watch の publishMode を partial に。残: 差分の配信の本番の 1 回目〔次の variant-watch〕と、実機・Sentry での確かめ）

owner_feedback: 済み（2026-12-28、要オーナー確認 3 点とも推奨どおり）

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
- `GET /admin/parts/<sha256>` を足す（今は `PUT` だけ）。項目 3 で、前の版のシェルの断片から素材の項目を引き継ぐのに使う
- **`/check` 用のスナップショット `recent:<native>` を軽くする**（レビュー指摘 2）。今の `saveRelease()` は版を丸ごと最新 10 件ぶん保存し、
  `/check` のたびに全部を JSON.parse している（2026-12-28 時点で版 1 件が約 53KB）。ここへ 47 本ぶんの `assets`（約 27KB）を足すと重くなるので、
  `recent:<native>` には `/check` が読む項目（version・native・channel・withdrawn・catalog など。実装のときに `handleCheck` が読む項目を洗い出して決める）だけを残し、
  `variants` の詳細と `assets` は `release:<版名>` 側だけに置く。この軽量化は差分の配信と関係なく今の `/check` にも効く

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
  - **(b) は build-shell ではなく ota-publish の仕事になる**（レビュー指摘 1）。R2 の `parts/<sha256>.json` は manifest の項目（ファイル名・ハッシュ・download_url）で、
    ファイルの実体ではない。build-shell は素材を www に置かず、ota-publish が前の版のシェルの断片を `GET /admin/parts/<sha256>` で取り、素材の項目を新しいシェルの断片へ合わせる（項目 3）
  - (b) で `misskey/` を要らなくするには、新しく作った variant だけが持つ素材（`packages/frontend/assets` 由来のもの、`*.sf2` など）を、variant のビルドの成果物（`frontends/<flavor>/`）に退避しておく仕組みも要る

### 項目 3: ota-publish に差分の配信を足す

- **対象**: `script/ota-publish.mjs`（組み立ては関数に切り出して `script/lib/` に置く）
- `publish --reuse-previous --only <a,b>` を足す。**`--reuse-previous` には `--only` を必須にする**（レビュー指摘 5）。手元の `frontends/` に古い variant が残っていても、
  `--only` に挙げた variant だけを手元から取り、ほかは基準の版から引き継ぐ。手元の古い成果物で本番を巻き戻さないため
  - 手元から取る variant の version が、基準の版の同じ variant より古ければ止める（`--allow-downgrade` を付けたときだけ通す）
- 基準の版の選び方（レビュー指摘 3。`--base <版名>` で指定もできる）
  - `--promote` を付けるとき（variant-watch はこれ）: 同じストアの版の、取り下げていない最新の **production** の版。それより新しい、取り下げていない beta の版があれば止めて、`--base` の指定を求める。
    「取り下げていない最新の版」にすると、未昇格の beta にだけ入っている variant が production に漏れる
  - `--promote` を付けないとき（beta に出す）: 取り下げていない最新の版（beta を含む）
- シェルの断片の素材（項目 2 の (b)）: 基準の版のシェルの断片を `GET /admin/parts/<sha256>` で取り、`client-assets/`・`twemoji/`・`fluent-emoji/` の項目を新しいシェルの断片に合わせる
  - 今 `ota-publish.mjs` の `walkFiles(staging)` の直後にある「client-assets が無ければ止める」確認（効果音・バブルゲームの素材。2026-12-25 の `2.0.6+ota.2.1` の事故で入れた）は、合わせたあとの項目に対して行う
  - 引き継ぐ項目の download_url の向き先（本番の CDN か `--local` の Worker の `/files` か）が今回の送り先と違えば止める
  - 手元で組んだ variant は今までどおりハッシュを取り、署名して断片を作る
  - それ以外の variant は、基準の版の `variants[name]`（part・断片の分け方・version・assets）をそのまま写す
  - `catalog.variants`・フォーク・バージョンの更新ログ・採番（n・m）は、写したものを含めた全体で今までどおり決める
- 引き継がずに止める条件
  - 基準の版の keyId・セッションの鍵が今の鍵と違う（暗号文と署名が合わない）
  - 基準の版の「組み方の版」が今と違う、または基準の版に `assets` が無い
  - 基準の版が取り下げ済み
- variant を外す `--drop <name>` を足す（今は `frontends/` から消すと外れる。差分の配信ではそれが「引き継ぐ」になるため、明示する）
- `--native 2.0.6,2.0.5` のように複数のストアの版に出すときは、ストアの版ごとに基準の版を選ぶ。基準の版が違うと www の中身も違うので、
  ストアの版ごとに `.ota/staging/` を作り直す（前のストアの版の `staging/vite/` や `.www-build-state.json` を残さない。レビュー指摘 8）
- 「組み方の版」は `script/lib/` の定数にして、build-shell（今は `flavorStamp` の `v: 3` が `build-shell.mjs` の中に直に書いてある）と
  ota-publish（空のファイルの置き換え・言語の分け方の規則）の両方から読む。どちらかの規則を変えたら上げる（レビュー指摘 7）

### 項目 4: Sentry のソースマップを、変わった variant のぶんだけ上げる

- **対象**: `script/upload-sourcemaps.mjs`・`script/ota-publish.mjs`・variant のビルド（`build-frontend-flavor.sh`・`collect-sourcemaps-step.fish`）・`src/shell-sentry/entry.js`
- 今は release と URL で突き合わせるので、引き継いだ variant のマップを新しい release に上げないと、その variant のスタックが読めなくなる。方式を決める
  - (a) **Debug ID の方式に切り替える**（推奨）。variant のビルドのときに JS へ Debug ID を入れ、マップは Debug ID で突き合わせる。release に依存しないので、
    variant を作ったときに 1 回上げればよい。ただし入れた時点で全 variant のファイルの中身が変わり、端末は一度だけ全部を取り直す
  - (b) release と URL の方式のまま、引き継いだ variant のマップを新しい release にも上げる。マップを手元に全部残すことになり、ストレージは減らない
- (a) にする場合、Sentry の Debug ID と `rewriteFrame` が書き換える URL（`app:///vite/<flavor>/...`）の関係、
  ストアのビルドの同梱分（`sync:store*` の `sourcemaps:store`）の扱いを先に調べる。調べることの一覧（レビュー指摘 4）:
  - Debug ID を入れる位置。言語別のバンドルとマップを作る `collect-frontend-sourcemaps`（locale inliner の出力に合わせる段）と、
    build-shell の `/vite/` → `/vite/<flavor>/` の書き換え（マップの列のずれの補正）の両方と干渉しないこと
  - Debug ID を中身から決める（ビルドのたびに変わると、変わっていない variant まで端末が取り直す）
  - `src/shell-sentry/entry.js` は `integrations: (defaults) => [...defaults, rewriteFramesIntegration(...)]` の順で並べている。
    `@sentry/capacitor` 4.6.0 の defaults が Debug ID の解決を含むか、それが `rewriteFrame` より先に動くかを確かめる
  - 移行のやり方。48 本をフルビルドし直さず、手元の `frontends/` に Debug ID を後から入れて全量で 1 回配る形にできるか

### 項目 5: variant-watch を差分の配信に切り替える

- **対象**: `script/variant-watch/lib/pipeline.mjs`・`workspace.mjs`・`preflight.mjs`
- 作った variant だけで `publish --reuse-previous --only <作った variant>` を実行する。`makeView` で全 variant を並べる手順をやめる
  - `makeView` は publish の段だけでなく、確かめの段（visitorCheck）・push の段でも使っている（`pipeline.mjs` の 4 か所）。
    確かめの段は、作った variant と既定の variant だけを並べた最小の場所で足りるかを決める（レビュー指摘 6）
  - publish の段の `--dry-run`（版名を決める呼び出し）にも同じ `--reuse-previous --only` を渡す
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

1. Sentry のソースマップを Debug ID の方式に切り替えるか（項目 4。推奨は切り替える。代償は全 variant の一度だけの取り直し。
   ただし、手元の `frontends/` に後から入れられるかを先に確かめる）
2. 差分の配信を既定にするか、指定したときだけにするか（推奨: variant-watch は差分、手で出すときは `--reuse-previous` を付けたときだけ。
   どちらも `--only` を必須にして、手元の古い variant で巻き戻さない）
3. 全量で配り直す機会を決めるか（推奨: 組み方の版・鍵を変えたときはスクリプトが全量を求める。それ以外は全量を強制しない）

レビュー（2026-12-28、Antigravity）の所見も 3 点とも推奨どおりだった。

**回答（2026-12-28、オーナー）: 3 点とも推奨どおり。**
1. Debug ID の方式に切り替える（後付けの移行ができることは下の「項目 4 の調査の結論」で確かめた）
2. variant-watch は差分、手で出すときは `--reuse-previous --only` を付けたときだけ差分。ただし variant-watch の既定は、
   Debug ID を入れた全量の配信が済むまで全量のままにする（`script/variant-watch/settings.json` の `publishMode` を `partial` にすると切り替わる）
3. 組み方の版・鍵が変わったときはスクリプトが全量を求める。それ以外は全量を強制しない

## 項目 4 の調査の結論（2026-12-28）

- **入れる位置**: variant のビルドで、`collect-frontend-sourcemaps`（言語別のバンドルとマップを作る段）の直後に、言語別の JS の**末尾**へ snippet と
  `//# debugId=<id>` を足し、マップに `debug_id`・`debugId` を入れる（`script/lib/debug-ids.mjs`・`script/inject-debug-ids.mjs`）。
  末尾に足すので既存の行・列は動かず、マップの mappings も変えない。snippet は `/vite/` を含まないので、build-shell の `/vite/<flavor>/` の書き換えと
  マップの列のずれの補正にも当たらない。frontends/ のコピー（2026.11.1・io、計 2697 本）で build-shell を通したあと、
  sourcemaps の JS とマップの Debug ID が全数一致し、www の JS と sourcemaps の JS が全数同じ中身で、元の build-shell の出力の先頭がそのまま残っていた
  （mappings も末尾の `;` を除いて全数一致）
- **ID の決め方**: `sha256(JS + "\0" + マップ)` から作る UUID v4 の形（sentry CLI 0.51 の `sourcemap inject` と同じ作り方）。
  ただし JS が `/vite/` を含むときは variant の名前も混ぜる（build-shell が `/vite/<flavor>/` に書き換えるので、書き換え前に同じ中身でも配るファイルとマップは variant ごとに違う。
  コードレビューで、本体の frontends/ の ja-JP に variant をまたいで同じ中身の JS が 6 組あると分かった）。
  同じ variant に 2 回入れても、別のコピーに入れても、同じ ID・同じファイルになることを確かめた。2026.11.1 と io のあいだで同じ ID は 0 件だった
- **マップを作らない variant**: calckey 系（cluckey）は `_sourcemaps_` を作らないので、版のメタデータの `debugIds` を `'no-maps'` にする。
  差分の配信で引き継いでも止めない（スタックは今までどおり元のファイルに戻らない）
- **sentry CLI との関係**: `npx sentry sourcemap inject --dry-run` に入れたあとの io（1342 本）を渡すと、全数を「入っている」と判定し（modified 0・skipped 1342）、
  ID も入れたものと一致した。そのため `upload-sourcemaps.mjs` は、variant の JS がすべて Debug ID を持つときだけ `--no-rewrite` を外して上げる
  （CLI は既存の ID をそのまま使い、ファイルを書き換えない）。release と URL も付けるので、Debug ID を持たない古い端末の版でもこれまでどおり読める
- **統合の順序**: 変える必要はない。`@sentry/core` 10.76 の `prepareEvent` は、event processor（rewriteFrames を含む）より前に元のファイル名で
  `frame.debug_id` を付け、processor のあとで書き換え後のファイル名を `code_file` にして `debug_meta.images` を作る。
  `prepareEvent` に `_sentryDebugIds` と rewriteFrames 相当の processor を渡して、書き換え後の `app:///vite/io/...` に Debug ID が付くことを確かめた
- **移行**: 48 本をビルドし直さなくてよい。`node script/inject-debug-ids.mjs --all frontends --frontends-in-place` で既存の frontends/ に入れられる
  （2 本で約 2 秒）。入れると variant のファイルの中身が変わるので、端末は使っている variant を一度取り直す。本体の frontends/ にはまだ入れていない

## 本番に出すときの順序

1. updater をデプロイする（`cd updater && npm run deploy`）。新しい ota-publish は、古い updater（一覧に `hasAssets` が無い・`GET /admin/releases/<版名>` が 404）を検出すると止まる
2. variant-watch の鍵を取り、`node script/inject-debug-ids.mjs --all frontends --frontends-in-place` で既存の frontends/ に Debug ID を入れる
3. 全量の配信を 1 回行い、差分の配信の種を作る（`publish --remote --native <版> --promote --sentry`。Sentry には全 variant のマップを Debug ID で上げる）
4. 以後、手で出すときは `--reuse-previous --only <a,b>`。variant-watch は `script/variant-watch/settings.json` の `publishMode` を `partial` にすると差分になる
5. 差分に切り替えたあとで手元の frontends/ を減らすなら `node script/prune-frontends.mjs`（`--apply` は `publishMode` が `partial` のときだけ動く）

## コードレビューの反映（2026-12-28、addf-code-review-agent）

| 指摘 | 対応 |
|---|---|
| Critical: frontends/ を減らした状態で全量を配ると、外した variant が本番から消える | 全量の配信で最新の production の版と variant の名前を比べ、欠けがあれば止める（`--drop` で挙げたものだけ外せる）。prune の `--apply` は `publishMode` が `partial` のときだけ |
| High: cluckey は `_sourcemaps_` が無く、`--sentry` 付きの差分の配信が必ず止まる | `debugIds: 'no-maps'` を足し、引き継いでも止めない。variant-watch の `--dry-run` に `--require-debug-ids` を付け、本番の配信の前に確かめる |
| Medium: variant をまたいで同じ中身の JS の Debug ID が衝突する | `/vite/` を含む JS は variant の名前を ID に混ぜる |
| Medium: `debugIds` が注入の途中の失敗でも true になる | debug-ids.json の数がマップの数と同じときだけ true |
| Medium: `compareVariantVersions` が prerelease と sha を誤る | prerelease は正式版より前、sha だけ違うもの・印の違うものは比べない（null、巻き戻しとみなさない） |
| Medium: 古い `--base` で引き継ぐ variant が黙って戻る | `--promote` のとき最新の production と比べ、戻る・消えるものがあれば止める（`--allow-downgrade`・`--drop`） |
| Medium: 差分の配信が止まると variant-watch が毎日同じところで落ちる | ota-publish は人の判断が要る止め方を終了コード 3 にし、variant-watch はそれを配信待ち（held）にする |
| Medium: fork 独自の client-assets の更新が差分では反映されない | **直していない**。同じ名前の素材は、手元に本家の最新の variant があるときだけ手元を使う。素材の出どころ（どの variant の素材か）を版に持たないと全量と同じ重ね方にできない。fork 独自の素材を変えたときは全量で配る |
| Medium: `debugIds` が true でも Sentry に上がっているとは限らない（`--sentry` なし・アップロードの失敗） | **一部だけ**。Debug ID のマップは release に依存しないので、あとから `upload-sourcemaps.mjs` で上げ直せば読める。上げたかどうかは版に記録していない |
| Low: シェルの断片の sha256 の照合・inject の位置引数の frontends/ のガード・prune の鍵・差分のときの Sentry の案内 | 4 件とも直した |

## 完了条件

- [x] updater が版のメタデータに `assets` と組み方の版を保存し、`GET /admin/releases/<版名>` で返す（vitest）
- [x] updater の `GET /admin/parts/<sha256>` と、`recent:<native>` に `/check` が読む項目だけを残す軽量化（vitest。`/check` の応答が変わらないこと）
- [x] 基準の版の選び方（`--promote` は最新の production、より新しい beta があれば止める）と、`--only` の必須・version が古いときの停止（テスト）
- [x] `build-shell --reuse-from` で、手元に無い variant を前の版の情報で埋めた www を組める（`test/script/ota-publish-partial.test.mjs` と、手元の wrangler dev への配信）
- [x] 全量と差分の `--dry-run` で、引き継いだ variant の断片・assets とシェルの断片の項目の一覧が一致する（テストで確かめる）
- [x] 鍵・組み方の版が違う、または取り下げ済みの基準では、差分の配信が止まる（テスト。`test/script/ota-publish-partial.test.mjs` で ota-publish を通して確かめた）
- [ ] 本番で、`frontends/` に同梱の 3 本と更新する 1 本だけがある状態から variant 1 本を差分で配り、`/check` と実機で確かめた <!-- human-judgment -->
- [ ] Sentry で、引き継いだ variant と更新した variant の両方のスタックが元のファイルと行で読める
- [ ] variant-watch が差分で配信する（コードと引数の単体テストまで。既定は全量のままで、本番の実行では未確認）
- [x] `CLAUDE.repo.md` のライブアップデートの節を更新した

## レビューの反映（2026-12-28）

Antigravity の計画レビュー（Critical・High 4 件、Medium 4 件）を、コードと突き合わせてから反映した。8 件ともコードの事実と合っていた。

| 指摘 | 確かめたこと | 反映先 |
|---|---|---|
| 1. 素材の引き継ぎは build-shell ではなく ota-publish の仕事。`GET /admin/parts` が無い。variant だけの素材の退避。client-assets の確認の位置・download_url の向き先 | `updater/src/index.ts` の parts は `PUT` だけ。client-assets の確認は `walkFiles(staging)` の直後 | 項目 1・2・3 |
| 2. `recent:<native>` の肥大化 | `saveRelease()` は版を丸ごと最新 10 件保存し、`/check` で毎回 parse する。版 1 件 約 53KB・assets 約 27KB | 項目 1 |
| 3. beta が production に漏れる | `promote` の仕組みがあり、基準を「取り下げていない最新」にすると未昇格の beta を拾う | 項目 3 |
| 4. Debug ID の入れる位置・決め方・統合の順序・移行のやり方 | `entry.js` は defaults のあとに `rewriteFramesIntegration` を置いている | 項目 4 |
| 5. 手元の古い frontends/ で巻き戻す事故 | 項目 6 で手元をキャッシュにすると起きうる | 項目 3（`--only` 必須・downgrade の停止） |
| 6. variant-watch の makeView は publish 以外でも使う | `pipeline.mjs` の 4 か所（確かめ・push・publish）と `--dry-run` の呼び出し | 項目 5 |
| 7. 組み方の版を共有の定数に | `flavorStamp` の `v: 3` は `build-shell.mjs` に直に書いてある | 項目 3 |
| 8. 複数のストアの版に出すときの staging | `.ota/staging/` は 1 つで、ストアの版をまたいで使い回している | 項目 3 |

## 本番投入後のレビューの反映（2026-12-29）

実装（5e91b23cdd 以降）への Antigravity の妥当性調査で見つかった 4 件を直した。4 件とも、直す前に落ちるテストを
`test/script/ota-publish-partial.test.mjs`（偽の管理 API の統合テスト）と `test/script/ota-partial.test.mjs` に足してから直した。

| 指摘 | 直し方 |
|---|---|
| High: マップの無い variant（cluckey）を `--only` に含めた `--sentry` の差分の配信が、upload-sourcemaps.mjs の「マップ付きでビルドされていません」で必ず失敗する | `sourcemapUploadTargets` で `'no-maps'` と、組んだ結果にマップのディレクトリが無い variant を除いてから渡す。0 本なら upload-sourcemaps.mjs を呼ばない（位置引数なしだとディレクトリの全 variant を上げるため）。全量の配信は変えない |
| Medium: 手元を減らしたあと、シェルだけ・`variant-rules.json` だけ・`--drop` だけを差分で配れない | `--only none` を「手元から取る variant は 0 本」として受け付ける（単独のときだけ）。build-shell に `--no-local-variants`（`--reuse-from` と一緒に使う）を足し、手元の variant を置かずに前の版の起動情報だけで組む |
| Medium: 差分の配信でも毎回 twemoji/・fluent-emoji/（約 43MB）をコピーしてハッシュを取る | build-shell は `--reuse-from` のとき既定で絵文字を置かず、ota-publish は基準の版のシェルの断片の項目をそのまま引き継ぐ。新しくするときだけ `--refresh-emoji`（今までどおり手元から入れ、同じ名前は手元を使う）。全量の配信は変えない |
| Medium: `--only` の手元の variant 自身の Debug ID が欠けていても通り、翌日の差分の配信で初めて止まる | `--sentry`・`--require-debug-ids` のとき、www を組む前に手元の `frontends/<flavor>/debug-ids.json` の件数とマップの件数を比べ、false なら終了コード 3 で止める（`'no-maps'` は通す）。全量の配信の `--sentry` は止めずに警告する（全 variant のマップを今回の release の名前で上げるので、その版のスタックは読めるため） |

直したあとの addf-code-review-agent のレビュー（Critical・High なし）で、次も合わせて直した: `'no-maps'` は `script/flavors.json` の `kind: calckey` に限る
（ほかの variant で `_sourcemaps_` が無いのは取り出しの失敗なので false）、`--only none` のときは手元の client-assets のキャッシュを混ぜない、
手元に絵文字が無いのに `--refresh-emoji` なら止める、合わせた結果に `twemoji/` が無ければ警告する、`--sentry` なしの案内のコマンドからマップの無い variant を外す、
テスト用の環境変数（`RIRICA_VARIANT_CHANGELOG`・`RIRICA_SOURCEMAP_UPLOAD_DRY_RUN`）が残ったままの `--remote` を止める。
残したもの: variant-watch は `--refresh-emoji` を付けないので、emoji-assets の版が上がっても定時の配信では絵文字が新しくならない（新しくするときは手で `--refresh-emoji` か全量で配る。版の記録・自動の検知は入れていない）。

続けて残りの 2 件を直した（どちらも直す前に落ちるテストを先に足した）:

- **配信の判断で止まったときの variant-watch の案内**: halt の文が理由によらず「全量で配り直すか・基準の版を選ぶか」だった。
  ota-publish は終了コード 3 で止めるとき、理由の種類を `[decision:<種類>] <variant,...>` の 1 行で出してから理由の文を出す（`script/lib/ota-decision.mjs`。
  種類は `base-choice`・`base-incompatible`・`downgrade`・`production-regression`・`partial-plan`・`local-debug-ids`・`local-maps-missing`・`inherited-debug-ids`・`missing-variants`）。
  マップの取り出しの失敗（`_sourcemaps_` が無い）は Debug ID の入れ直しでは直らないので、`local-debug-ids` と分けた。
  pipeline の publish の段は印を読み、ota-publish の理由の文と種類ごとの次の手（Debug ID の欠けなら staging の variant に `inject-debug-ids.mjs` を当ててから `run`、
  鍵・組み方の違いなら全量の配信をオーナーに確かめる、など）を `publishDecision` に入れ、報告（`reports/<runId>.txt`）に「配信の判断で止まった」として出す。
  `--dry-run` を通ったあとの本番の呼び出しが終了コード 3 で止まったときも、失敗ではなく同じ配信待ちにする。テスト: `test/variant-watch/publish-decision.test.mjs`、
  `test/script/ota-publish-partial.test.mjs`（各止め方の印と、ota-publish の出力から次の手を組めること）
- **全量の配信の `--variants --sentry` で、マップの無い variant（cluckey）を含めると upload-sourcemaps.mjs が終了コード 1 で失敗する**: 差分の配信と同じく
  `sourcemapUploadTargets` でマップの無い variant を外して渡し、0 本なら呼ばない。`--variants` なしの全量の配信は変えない（位置引数なしで全 variant を上げる）。
  テスト: `test/script/ota-publish-partial.test.mjs` の「全量の配信の --variants --sentry」

## AI 実装時間見積もり

3〜4 セッション（Sentry の方式の調査と、レビューで足した updater の軽量化・基準の版の規則を含む。Debug ID に切り替える場合は、variant の作り直しの時間が別にかかる）
