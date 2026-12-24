---
title: variant の作り直しを無人で完走させる（variant-watch の作業場所・入力待ちの除去・再開・確かめ）
created: 2026-12-19
last_verified: 2026-12-25
depends_on:
  - file: .claude/addf/plans/0010-variant-telemetry-and-update-tickets.md
  - file: script/variant-watch/run.mjs
  - file: script/variant-watch/lib/pipeline.mjs
  - file: script/variant-watch/lib/classify.mjs
  - file: script/variant-watch/lib/review.mjs
  - file: script/variant-watch/lib/snapshot.mjs
  - file: script/ririca-統合.sh
  - file: script/build-shell.mjs
  - file: script/lib/flavor-version.mjs
---

# variant の作り直しを無人で完走させる

Plan 0010 で、版の不一致から OTA までを `node script/variant-watch/run.mjs` 1 本で進める仕組みを作った。そのとき決めたことと、踏んだ罠を残す。

## 作業場所は「misskey/ の git worktree」を持つ superproject の worktree

- 共有の `misskey/`（submodule）で統合すると、別のブランチをチェックアウトしたまま残り、ほかのセッションを混乱させる（2026-12-18 に ririca-main-cherrypick のまま残っていた）
- 専用の worktree（`../missRirica-client-wt-variant-watch`）の `misskey/` を、**いつもの `misskey/` の git worktree**（`git -C misskey worktree add --detach`）にする。
  オブジェクト・ref・remote・**rerere の記録（.git/modules/misskey/rr-cache）を共有**できるので、手で解いた衝突の解き方がそのまま効く
- 統合ブランチ名は `vw/ririca-main-<flavor>` にする。`ririca-main-<flavor>` はいつもの `misskey/` でチェックアウトされていることがあり、同じブランチは 2 つの worktree で開けない
- 新しい worktree の `misskey/` には node_modules が無いが、pnpm のストアがあるので `pnpm install` と frontend のビルドは 30 秒〜数分で終わった（kinel、2026-12-19）
- 旧タグの `fluent-emojis` は、いつもの `misskey/` のものへシンボリックリンクにする。除外の `.git/modules/misskey/info/exclude` は `/fluent-emojis`（末尾の `/` なし）なのでリンクにも当たる。
  `.gitignore` の `frontends/` のような末尾 `/` のパターンはシンボリックリンクに当たらない（worktree の `frontends`・`node_modules` のリンクは `git status` に `??` で出る）

## 作った variant を本体の frontends/ に混ぜない

- `archive-flavor-output.mjs` と `build-shell.mjs` に `RIRICA_FRONTENDS_DIR` を足し、成果物は `frontends.bak/vw-<runId>/staging/` に置く
- 確かめと OTA は `frontends.bak/vw-<runId>/view/`（`frontends/` の各項目へのシンボリックリンク＋作った variant へのリンク）を `RIRICA_FRONTENDS_DIR` にして行う。
  `build-shell.mjs` は `readdirSync({ withFileTypes: true })` の `isDirectory()` で variant を拾っていたため、シンボリックリンクの variant も拾うようにした
- 本体の `frontends/` に入れるのは OTA を配り終えてから。こうすると push より前に落ちても本体は変わらず、巻き戻しは「worktree を戻して退避の場所を消す」だけで済む
- worktree は 2.0 のコミット済みの状態で動く。**`RIRICA_FRONTENDS_DIR` を扱えない古い 2.0 だと、成果物が worktree の `frontends`（本体へのリンク）に書かれる**。
  build の段の最初に、worktree のスクリプトがこの変数を扱えるかを確かめてから作る

## 入力待ちを全部なくす

- `ririca-統合.sh` は衝突で `read` を待つ。`RIRICA_NONINTERACTIVE=1` で終了コード 3 にして止め、cherry-pick の途中の状態を残す。Claude が解いたら `git rerere` で記録し、統合を最初からやり直す（rerere が同じ解き方を当てる）
- 子プロセスは `stdin` を閉じ、`CI=true`・`GIT_TERMINAL_PROMPT=0`・`GIT_EDITOR=true`・`npm_config_yes=true` を渡す（`npx prettier` の取得の確認・`cherry-pick --continue` のエディタ）
- 長いコマンドの出力はログのファイルに書き、成否は終了コードと成果物（`meta.json`）で見る

## 分類の要点（lib/classify.mjs）

- `recommendVariantDetail` が fork の variant を選んでも、**規則に当たったのか近い本家に落ちただけか**を区別する（`ruleMatched`）。落ちただけなら新しい fork の候補
- **リポジトリの規則でしか見分けられない fork**（taiyme・resonite.love の anatawa12・type4ny）は、版の接尾辞が違っても作り直しでは揃わない。元の本家の版（年月）がサーバーのほうが新しいときだけ作り直す
- nodeinfo の `software.name` は fork でも `misskey` を名乗る（MISTEMS・io・tempura・ltn など）。CherryPick は `cherrypick`。`sharkey`・`calckey`・`firefish`・`cluckey` は手で variant を作る対象で、除外せず「確認が必要」にする（2026-12-22 から。`cluckey` は mkkey.net の名乗り）。これ以外（`corpsekey` など）を Misskey 以外として除外する
- base がタグ（azkey・cherrypick・hataskey・mogestudio）の variant は、作り直しても同じ版になる。自動では作らず「確認が必要」にする。
  控え（`origin/base-ltn`・`origin/base-type4ny`）は、2026-12-25 から `flavors.json` の `snapshot` で取得元を書き、build の段が作り直す（下の「確認の段と控え」）
- 作ったあとは、`meta.json` の版（`-ririca.N` を外す）がサーバーの版と揃うかを `sameServerVersion` で確かめる。サーバーが別のブランチを使っている（io/io と io/main など）のを見つけられる
- 「接尾辞が違っても元の本家の版が同じなら良し」とするのは、**リポジトリの規則でしか見分けられない fork だけ**（分類の `matchedBy: 'repository'`、版の規則の無い新しい fork）。
  初回の本番の実行（2026-12-19）では全 fork にこの緩い比べ方を当てていて、hanami（サーバー 29942）に 29936 の版を作ったのを通していた。
  原因は手直しコミット「版を hanami の名乗りに合わせる」が package.json の version を前回の数（29936）で埋め込んでいること。base（acea4e8f2c = 29942 件目）は正しかった。
  手直しコミットが版を固定の値で書き換える variant は、作り直すたびに数え直しが要る。
  → 同じ日に、`script/flavors.json` の `versionFromCommitCount`（`{ "format": "{base}-hanami.{count}" }`）で、`ririca-統合.sh` が統合のたびに base のコミット数から版を作るようにした
  （`script/lib/flavor-version.mjs`。版は「Version updated to:」のコミットに入るので、force push される統合ブランチに固定の数が残らない。手で作り直す build-frontend-flavor.sh と variant-watch の build はどちらも
  `ririca-統合.sh` を通るので両方に効く。build-flavor-only.sh は統合済みのブランチを組むだけで、数は base で決まるから統合し直さない限り変わらない）。
  手直しの cd68f24190 は旧統合ブランチ（origin/ririca-main-hanami）の先頭から外し、積み直しの対象から除いた。
  照合はシェルの `normalizeServerVersion` がサーバーの `+<16 進>` を外すので、MissRirica の版に `+<ハッシュ>` は付けない。
  variant-watch の build は、worktree の `ririca-統合.sh` が `flavor-version.mjs` を呼ぶ版かを最初に確かめる（古い 2.0 だと数え直されない）

## テストを実物のデータに依存させない

試しの実行で、verify の `npm test` が落ちた。原因は、除外の一覧（`script/variant-watch/ignore.json`）が空であることを前提にしたテストで、
実行が除外を 1 行足したため。**variant-watch が書き足していくデータのファイルを、テストの入力に使わない**（固定の文字列を使う）。
同じく、判定の確かめの例 `test/variant-watch/rule-cases.json` は「足していく」前提のテスト（各行をいまの規則で確かめる）にしてある。
初回の本番の実行（2026-12-19）でも、`classify.test.mjs`・`data-ops.test.mjs` が実物の `script/variant-rules.json`・`flavors.json` を読んでいて、buiso を足した直後の verify で落ちた。
分類・データの当て直しのテストは `test/fixtures/variant-watch/` のスナップショットを読む。実物を読んでよいのは「行が増えても通る」形の整合性の確かめ
（`test/shell/variant-select.test.mjs` の固定の名前の一覧での判定、`rule-cases.test.mjs`）だけ。直したら、実行が足すデータを当てた状態で `npm test` を通してみる

## 配った版が無いときの check

作ったものが全部落ちても、除外の一覧（`ignore.json`）のような全体のデータはコミットされる。このとき published は空で、check は「確かめる版が無い」で NG・配信待ちにしていた（2026-12-19）。
配った版も fork へ push したものも無ければ check は通す。そういう配信待ちが state に残っていたら、`decideRecovery` は続けずに最初からやり直す（持ち越しは history.json に書き済み）

## レビューで足した守り（2026-12-19）

- **fork のビルドは fork のコードを手元で実行する**（pnpm install のスクリプト・vite の設定・`scripts/`）。新しい fork が本家に対して依存・ビルドの入口を変えていたら確認が必要にする（`lib/trust.mjs`）。
  比べ方は「本家との共通の祖先からの fork の差分」。ファイルは差分の `git patch-id`、package.json は鍵ごとに「fork が本家と違えた項目」を要約にするので、本家側の変化に引きずられない。
  既知の variant は前回の base（`origin/base-<flavor>`）の要約と比べ、増えたものだけを数える（kinel・io・hanami の作り直しは 0 件だった）。
  `src/` の下の `scripts/`（アプリのコード）と `engines` は数えない（hanami で誤検出した）
- fork のソースは `RIRICA_STRICT_INSTALL=1` で、frozen-lockfile に失敗したら `--dangerously-allow-all-builds` で入れ直さずに終了コード 4 で止める（手での作り直しは従来どおり再試行する）
- worktree の土台は常に `origin/2.0`。手元の 2.0 を土台にすると、いつものセッションの未 push のコミットが無人の実行と一緒に push される。
  いつものチェックアウトは「2.0 で・綺麗で・早送りできる」ときだけ揃える
- fork への force push は、作り始めたときに読んだ origin の位置で `--force-with-lease=<ref>:<sha>`（無かった ref は空で「無いこと」を確かめる）。
  push した直後に落ちて記録できなかったときは、origin がもう新しい統合を指しているかで見分ける
- 外へ出す段（OTA・push）は、成功の直後に state を書き、再開では外の状態（`/check` の production・origin の ref）を見て二度やらない
- `MISSRIRICA_VW_DRY_BASE=refs/heads/2.0` は試しの実行だけに効く。まだ push していないスクリプトの変更を `--dry-run --try-build` で試すときに使う
- 入口の変更を人が確かめたら、`script/variant-watch/reviewed-bases.json` に flavor と commit（40 桁）を記録する（2026-12-20、shrimpia・tempura で初回）。
  trust.mjs は「前回の base」と「確かめ済みの commit」のどちらかと同じ path・digest の項目を数えない。digest は中身で決まるので、fork がさらに変えればまた確認が必要になる

## 確認の段と控え（2026-12-25）

「確認が必要なことが分かった、確認はしていない」で止めると、オーナーが読むまで 1 日近く止まっていた（12-20〜12-24 の報告: shrimpia・tempura・design・hanami・bscone・type4ny は、
どれもオーナーが手で読んで通すまで止まった）。差分の要点を機械で抜き出し、/variant-watch の Claude が読んで判断する段（`lib/review.mjs`、終了コード 5）を足した。

- 抜き出しは「止める項目」と「確かめる項目」に分ける。止める項目（install のときに動く scripts、知らない取得元、pnpm の許可の追加、難読化、ネイティブのバイナリ、integrity の不一致）は `--approve` をスクリプトが断る。
  読む人が見落としても危ないものは通らない、という形にしておく
- lockfile は pnpm の v9 で、1 つのファイルに文書が 2 つある（`packageManagerDependencies` の文書と本体）。`packages:` を文書ごとに読み、名前と版の組で本家・前回の base と比べる。
  キーに `:` を含むもの（tarball の URL の依存）を落とさないように、キーの正規表現は最後の `:` まで取る
- npm レジストリの確かめは `https://registry.npmjs.org/<名前>/<版>` を GET する（認証なし）。`dist.integrity` と lockfile の integrity を比べ、`scripts` の install 系の有無を見る
- `package.json` の scripts が実行するファイル（`node ./build.js`）は、ビルドの入口の正規表現（`scripts/`・`*.config.*`）に当たらないことがある。scripts の値から拾って差分を載せる（ltn の misskey-games で見つけた）
- `execa(` は `exec(` の正規表現に当たらない。コマンドの実行のパターンは execa・zx の `` $` `` も入れる
- 控えの作り直し: tarball は信頼しない入力として、展開の前に `tar -tzf` と `tar -tvzf` の行数を揃えて名前と種類を確かめ、展開の後にもう一度歩いて確かめる。
  ltn の tarball は最上位のディレクトリが無い平らな形で、`fluent-emojis/.git`（submodule の印）を含む。`fluent-emojis/` は取り込まない
- 親のタグは、同じ年月のタグ（試験版を含む）と前の正式版のうち `git diff-tree --shortstat` で一番差分の小さいものにする。ltn 29309 は 2026.12.1-rc.0（1098 ファイル）で、2026.12.0 は 1269 ファイルだった
- 1 コミットの base は `commit-tree` に作成日時を固定して作る。同じ実行の中で作り直しても同じ sha になる
- 試しの実行で `MISSRIRICA_VW_HOME` を別の場所にすると、鍵もその場所に作られる。定時の実行とぶつけないための鍵は、別に `~/.cache/missririca-variant-watch` の側で取る
- 2026.12.1-rc.0 から、本家の boot.js が `CLIENT_MODULE_PRELOADS`（base.tsx のインラインの定数）を読む。シェルの launcher.js は `CLIENT_ENTRY`・`LANGS` しか置かないので、
  rc.0 以降を base にした variant は visitor で開けない（ltn 29309 の試しの実行で `CLIENT_MODULE_PRELOADS is not defined`）。シェルの修正が要り、variant-watch は「確認が必要」で止まる

## 持ち越しの回数と、手で配ったもの（2026-12-25）

- history.json の持ち越しの `count` は実行のたびに数える。手で何度も実行し直すと、1 日で「4 回」になる（type4ny、12-23 17:18 〜 12-24 20:29）。
  そのため「2 日以上止まっている」は回数ではなく、初めて見た時刻（`firstSeenAt`）からの経過で判断する
- 持ち越しは run でしか更新されない。手で作って配った（type4ny の 2.0.6+ota.2.5）あとも、次の run までは持ち越しに残り、報告や status に出続ける。
  次の run は catalog と版が揃っていれば F（記録だけ）に分類して外す。`status` は `/check` の production と照らして「手で配った」と出す


## 確認の段は読めないものを止める（2026-12-25 のコードレビュー）

最初の実装は、行単位の正規表現で lockfile・pnpm-workspace.yaml を読んでいて、レビューで「何も出ずに通る」経路が見つかった。直した要点:

- YAML は `yaml` パッケージで読み、読めない・形が想定と違うものは止める（インデント 4 の lockfile、0 桁目の列 `- evil`、流れ形式 `[evil]`、ブロック形式の resolution を正規表現は読めなかった）
- lockfile は、同じ `name@version` でも resolution 全体（integrity・tarball・repo・commit）を本家・前回と比べる。integrity だけ比べると、integrity を外して tarball の URL に差し替えたものが通る
- git のパス一覧は `-z` で読む（`core.quotePath` の既定で、非 ASCII のパスが引用符付きになり正規表現に当たらない）。内容の差分は `--text --no-ext-diff --no-textconv` と `:(literal)` の pathspec で読む（NUL を 1 つ入れるとバイナリ扱いで差分が隠れる。`#` を含むファイル名を package.json の鍵の印と取り違えない）
- package.json の scripts が実行するファイル（`node ./build.js`）と、設定ファイルが相対パスで読み込むファイル（1 段）も入口に数える（`trust.mjs` の executedFilesOf）。ltn 29309 では vite.config.ts が読む rollup のプラグインが入った
- npm レジストリで確かめられなかった依存・git の失敗・差分の上限超えは、警告ではなく止める項目にする
- `tar -tv` は `--numeric-owner` で読む（所有者の名前に空白を入れると大きさの欄がずれ、展開の大きさの上限をすり抜ける）
