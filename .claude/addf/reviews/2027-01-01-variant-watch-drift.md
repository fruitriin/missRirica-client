# レビュー結果: variant-watch の「確認が必要」の扱いのドリフト確認

- 対象コミット: `d7b7ceef16`・`3a1b413a50`（関連: `0bc1432e3d`・`44d7a035d8`）
- レビュー日: 2027-01-01
- 方針: 読むだけのレビュー（ファイル未変更）

## 総評

オーナーの方針（「エージェントが確認できるものは指示を待たずに調査・作成まで進める」「オーナーに回すべき境界は守る」）の骨格はよく整理されており、`CLAUDE.repo.md`・各スキル・Plan 0010 の大枠は揃っています。
一方で、**監査のすり抜け余地（安全の穴）**と、**`--reject` や全量配信・`failed` ステータスの扱いに関するファイル間の食い違い**がいくつか見つかりました。

指摘は合計 **8 件（重いもの 4 件・中 3 件・軽 1 件）** です。

---

## 重い指摘（4 件）

### 1. 上流との突き合わせ監査にすり抜けの余地がある（かつ `reviewed-bases.json` の影響範囲が広い）

- **ファイルと行**: `.claude/skills/variant-watch/SKILL.md` L131-148（「止める項目に当たったとき（Claude の監査）」）
- **ずれの種類**: 安全の穴
- **理由**:
  1. **「止める項目だけ」を上流と比べると、150 件上限や確かめる項目を見落とす**: L131-132 は「止める項目のファイルの blob・依存の取得元・integrity を比べる」と読める。しかし `lib/review.mjs` は npm 依存の追加が 150 件を超えると `checkRegistry` を先頭 150 件で打ち切り、`review-<flavor>.md` にも先頭 150 件しか載せない。fork が「本家の lockfile に 1 件だけ悪意ある依存を混ぜた」場合、止める項目に並んだ箇所だけを上流と比べても 151 件目以降を見落とす。
  2. **ファイル単体の blob 一致でも、別ファイルの変更との組み合わせで悪用できる**: たとえば `pnpm-lock.yaml` 内の依存 X（install スクリプトあり）自体は上流と同じでも、上流では `allowBuilds` に入っていなかったのに fork が `pnpm-workspace.yaml` で X を許可した場合、lockfile 側だけ「上流と同じ」と外すと実際に実行されるスクリプトを読み落とす。同様に、複数の上流の版から都合よく「どれかの版にあった」とパッチワークするのも危険（古い脆弱な版や非推奨スクリプトの復活）。
  3. **「上流」として信頼してよい範囲が未定義**: 「MisskeyIO 系なら MisskeyIO のその版（`io/main` との共通の祖先など）」とあるが、信頼してよい上流の範囲を限定しないと「fork A が未監査の fork B を基にしているから fork B と比べる」という連鎖が起きうる。
  4. **`reviewed-bases.json` は commit のビルドの入口全体を永続承認する**: `lib/trust.mjs` の `judgeBuildTrust` は、`reviewed-bases.json` に載った commit の `riskyItemsOf` 全体（止める項目だけでなく確かめる項目や他の入口ファイルも含む）を以後の baseline にする。止める項目だけを監査して記録すると、見落とした変更が以降の自動ビルドでも永久にノーチェックで通る。
- **直し方の案**:
  - 手順 1 で比べる相手を「信頼済みの単一の上流（本家 `upstream` の 1 つのタグ、または MisskeyIO のように既知で信頼済みの特定の上流の 1 つの commit）」に限定する。
  - 比べる範囲を「止める項目だけ」ではなく、**選んだ単一の上流と `commit` のあいだのビルドの入口全体**（`package.json`・`pnpm-lock.yaml`・`pnpm-workspace.yaml`・`.npmrc`・`.pnpmfile*`・`scripts/`・`patches/`・`*.config.*`・バイナリ・scripts や config から参照されるファイル）の差分にし、「上流と完全一致し、かつ実行・許可の条件も上流と同じもの」だけを監査対象から外す。
  - lockfile が 150 件超のときは、選んだ上流の `pnpm-lock.yaml` と `commit` の `pnpm-lock.yaml` をスクリプト等で全件突き合わせ、上流に無い（または resolution が違う）項目を 151 件目以降も含めてすべて監査することを明記する。
  - 手順 3 に「`reviewed-bases.json` に記録すると、その commit のビルドの入口の変更がすべて以後の基準になるため、止める項目だけでなく `review-<flavor>.md` の確かめる項目と上流との差分全体を確認してから記録する」と明記する。

---

### 2. 「ネイティブのバイナリ・読めない lockfile」の監査基準が広すぎる

- **ファイルと行**: `.claude/skills/variant-watch/SKILL.md` L140
- **ずれの種類**: 安全の穴・広すぎる
- **理由**:
  - L140 に「ネイティブのバイナリ・読めない lockfile: 何のファイルか・ビルドで使われるかを読む。ビルドで使われず目的が分かれば問題なしとする」とある。
  - **読めない lockfile**: ルートの `pnpm-lock.yaml` などビルドに使う lockfile が YAML として壊れている・形が想定と違う場合、依存関係と integrity の検証自体が成立しない。これを「目的が分かれば問題なし」で通せる書き方は危険。
  - **ネイティブのバイナリ**: 「ビルドで使われない」だけでは不十分で、`packages/frontend/` の素材や `public/` に置かれて**配布物（OTA バンドル）に入り、利用者の端末で実行される `.wasm` 等**を除外できない。バイナリはソースのように全文監査できないため、上流由来でないバイナリが配布物に入るならエージェント単独で通すべきではない。
- **直し方の案**:
  - 「読めない lockfile」と「ネイティブのバイナリ」を分けて書く。
  - **読めない lockfile**: ビルドに無関係なサブディレクトリ（例: テスト用フィクスチャ等）のファイルと確認できた場合を除き、ビルドに使う lockfile が読めないものは監査が成立しないので**オーナーに回す**。
  - **ネイティブのバイナリ**: 「ビルドで使われず、**かつ frontend の配布物（`www/vite/<flavor>/`）にも入らない**と確かめられるもの」に限り問題なしとする。ビルドで実行される・または配布物に入る fork 由来のネイティブバイナリ／wasm はオーナーに回す（上流と blob が一致するものは手順 1 で除外済み）。

---

### 3. 確認の段で「怪しい」と判断して `--reject` したものまで「Claude が片付けるもの」に含まれている

- **ファイルと行**:
  - `.claude/skills/variant-watch/SKILL.md` L122-123 vs L183
  - `.claude/addf/plans/0010-variant-telemetry-and-update-tickets.md` L48
  - `script/variant-watch/lib/pipeline.mjs` L398
  - `script/variant-watch/run.mjs` L633・L671
- **ずれの種類**: 広すぎる・矛盾
- **理由**:
  - `variant-watch/SKILL.md` L122-123 では、止める項目に当たらなくても怪しいもの（ビルドに要らない通信・秘密の読み出し・typosquatting 等）があれば `--reject` し、「これらはオーナーに回す」と定めている。
  - しかし同ファイル L183 の「Claude が片付けるもの」の表に「確認の段で止める項目に当たった・**`--reject` した**」と並び、Plan 0010 L48 も「または Claude が確認の段で止めた（`--reject`）」を「Claude が片付けるもの」に入れている。
  - さらに `pipeline.mjs` L398・`run.mjs` L633・L671 のメッセージも、過去の `--reject` を一律に「監査して問題が無ければ `reviewed-bases.json` に記録して作る」と案内している。
  - このままだと、ある実行で「怪しい」と判断して `--reject` した commit が、次の実行や別のセッションで「前に確認の段で止めた commit（監査して問題が無ければ記録する）」として再び片付け対象に回り、オーナーに回すべきものがすり抜けるリスクがある。
- **直し方の案**:
  - `variant-watch/SKILL.md` L183・Plan 0010 L48 を「確認の段で**止める項目に当たった（そのため `--reject` で一旦止めた）**」に限定する。
  - 止める項目が無いのに中身を読んで怪しいと判断して `--reject` したものは、そのまま「オーナーに回すもの」とし、次の実行で「前に確認の段で止めた commit」に出たときは **`rejected.reason` を確認し、怪しい理由で止めたものなら再度片付けずオーナーに回す**と明記する。
  - `pipeline.mjs` L398・`run.mjs` L633・L671 の文言も「止める項目で止めたものは監査して〜。怪しいものが見つかって止めたものはオーナーに回す」と 2 通りを書き分ける。

---

### 4. 「手で作る」経路の配信前チェックだけでは、他サーバーの振り分けが変わる規則変更を防げない

- **ファイルと行**: `.claude/skills/variant-watch/SKILL.md` L228-235（「確認が必要なものを片付ける」手順 3・4）
- **ずれの種類**: 安全の穴・広すぎる
- **理由**:
  - 手順 4（「配る前に確かめる」）は、`--dry-run` で「版名がフォーク・バージョンだけの更新（`+ota.<n>.<m>` の `m` だけが上がる）で、変わるのが対象の variant だけか」を見て、シェルの更新（`+ota.<n>.0`）でなければ production まで配ってよいとしている。
  - しかし `live-update/SKILL.md` L31・`add-frontend-variant/SKILL.md` L117 のとおり、`script/variant-rules.json`（と `default`）は `ririca-assets.json` に入るため**シェルの指紋（`shell-hash.mjs`）を変えず、版名は `m` だけが上がる**。
  - `variant-watch` のスクリプト経由なら `verify` 段が既存サーバーの振り分け不変チェックを機械的に行うが、**「手で作る」経路では `npm test`（固定のテストケース）しか走らず、他のサーバー（`labels` の代表サーバーや今回の版の不一致のサーバー）の振り分けが変わる規則変更や `default` の変更が混ざっていても `--dry-run` の版名チェックを素通りする**。
- **直し方の案**:
  - 手順 3（「手で作る」）または手順 4（「配る前に確かめる」）に、`script/variant-rules.json` を変えたときは **`script/bundled-variants.json` の `default` を変えていないこと、および既存のサーバー（`labels` の代表サーバーや直近の版の不一致のサーバー）の振り分けが変わらないことを確かめてから配る**ことを明記する（可能なら `variant-watch` の振り分け不変チェックと同じ確認手順を添える）。

---

## 中程度の指摘（3 件）

### 5. production 配信の了承例外に「全量の配信」が含まれるかが文書間で矛盾している

- **ファイルと行**:
  - `.claude/skills/live-update/SKILL.md` L8-12
  - `CLAUDE.repo.md` L221-222・L236
  - `.claude/skills/variant-watch/SKILL.md` L232-235・L290-291・L309
- **ずれの種類**: 矛盾・広すぎる
- **理由**:
  - `live-update/SKILL.md` L12 は「シェルの更新（n が上がる）や**全量の配信が要るもの**は、今までどおりオーナーの了承を得る」と明記している。
  - 一方、`CLAUDE.repo.md` L221-222・L236 と `variant-watch/SKILL.md` L232-235 には「全量の配信が要るもの」の除外が書かれておらず、シェルの指紋（`m` だけが上がる）さえ満たせば全量配信も了承なしで配れるように読める（`client-assets` 変更で全量が必要なときなど）。
  - また逆方向の矛盾として、`variant-watch` の定時の実行自体は `script/variant-watch/settings.json` の `publishMode` が既定 `full`（全量）であるため、`live-update/SKILL.md` L12 の「全量の配信が要るものはオーナーの了承を得る」を文字どおり読むと、`publishMode: full` の定時実行まで止めるべきに見えてしまう。
- **直し方の案**:
  - 3 つの文書で条件を揃える:
    - **了承なしでよい範囲**: (a) `variant-watch` の定時の実行（`settings.json` の `publishMode` に従う）、(b) 「確認が必要」の片付けで**差分の配信（`--reuse-previous --only <flavor>`）**によりフォーク・バージョンだけ（`m` だけ）を上げる OTA。
    - **オーナーの了承が要る範囲**: シェルの更新（`n` が上がる）が混ざるもの、**差分の配信ができず全量の配信に切り替える必要があるもの**（`base-incompatible`・`inherited-debug-ids`・`client-assets` 変更など）、および手動での全量の配信。

---

### 6. GitHub 検索等で見つけたソースが「そのサーバーのものか確かめられない」場合にオーナーに回す条件が抜けている

- **ファイルと行**:
  - `.claude/skills/variant-watch/SKILL.md` L184・L199-210
  - `.claude/skills/add-frontend-variant/SKILL.md` L26-28
- **ずれの種類**: 広すぎる・安全の穴
- **理由**:
  - `variant-watch/SKILL.md` L184 は「新しい fork のソースが見つからない」ときに `add-frontend-variant` の「0. ソースを探す」で探して作ることを Claude に任せている。
  - `add-frontend-variant` L26 には「`/api/meta` の `feedbackUrl`、サーバーのお知らせ・管理者のノート・**GitHub の検索で探す**」とある。
  - しかし `variant-watch/SKILL.md` の「オーナーに回すもの」（L199-210）にあるのは「タグの付け替えなどで、サーバーが動かしている commit を決められない」だけで、**`/api/meta` に `repositoryUrl` も `providesTarball` も無く、GitHub 検索等で見つけたリポジトリが本当にそのサーバーの公式ソースか確証を持てない場合**（同名の別人の fork を誤認するリスク）の歯止めが明記されていない。
- **直し方の案**:
  - 「オーナーに回すもの」の「タグの付け替えなどで、サーバーが動かしている commit を決められない」を「**リポジトリが本当にそのサーバーのソースか確かめられない**、またはタグの付け替えなどでサーバーが動かしている commit を決められない」に広げる。
  - `variant-watch/SKILL.md` L184 でも、`/api/meta`（`repositoryUrl`・`providesTarball`・`feedbackUrl`）やサーバー自身のお知らせ・管理者の案内から辿れるものに限り Claude が進め、GitHub 検索だけで推測したリポジトリはオーナーに回す基準にすると安全。

---

### 7. `status: 'failed'`（「失敗」）になる項目が、終了コード 0/1 の分岐では片付け対象から漏れる

- **ファイルと行**:
  - `.claude/skills/variant-watch/SKILL.md` L18-22・L192
  - 参照コード: `script/variant-watch/lib/pipeline.mjs` L430・L467・L622・L635
- **ずれの種類**: 狭すぎる・矛盾
- **理由**:
  - `variant-watch/SKILL.md` L192 の「Claude が片付けるもの」には「visitor で開けない・`npm test`・`lint`・`build:shell` が通らない」が入っている。
  - しかし実装上（`pipeline.mjs` L622・L635・L430・L467）、`npm test`・`lint`・`build:shell`・統合・ビルドの失敗は `status: 'needs-confirmation'`（報告上「確認が必要」）ではなく `status: 'failed'`（報告上「失敗」）として出力される。
  - それに対して `variant-watch/SKILL.md` L18-20（終了コード 0）は「報告に**『確認が必要』が残っていれば**…その場で片付ける」、L22（終了コード 1）は「報告の『止まった』『失敗』の行を読み、**原因をオーナーに伝える**」となっている。文字どおり従うと、`npm test`・`lint`・`build:shell`・ビルドの失敗が報告に出ても「確認が必要」ではないため片付けに進まず、オーナーに投げて止まってしまう。
- **直し方の案**:
  - L18-20（終了コード 0）を「報告に『確認が必要』や『失敗』（`npm test`・`lint`・`build:shell`・ビルドの失敗など）が残っていれば、下の『確認が必要なもの』の表で分け、Claude が片付けるものをその場で片付ける」に改める。
  - L22（終了コード 1）も、配信の判断で止まったとき以外に「原因が Claude が片付けるものに当たるなら調べて直す」旨を添える。

---

## 軽微な指摘（1 件）

### 8. 古いコメント・例示・分類表の残存

- **ずれの種類**: 狭すぎる・矛盾（軽微）
- **該当箇所と直し方の案**:
  1. `script/variant-watch/lib/review.mjs` L14: ファイル冒頭コメントが `// 「止める項目」（blockers）が 1 つでもあれば、Claude は通せない（run.mjs review --approve が断る）。オーナーへ報告して止まる。` のまま。`formatReview`（L638）に合わせて「実行が終わったら上流と突き合わせて監査する」に更新する。
  2. `script/variant-watch/reviewed-bases.json` L2（`$comment`）: 「人が確かめた」「追記の手順は `.claude/skills/variant-watch/SKILL.md` の『確認が必要を外す』」が古い（見出しは「止める項目に当たったとき（Claude の監査）」に変わっており、エージェントの監査でも追記する）。
  3. `.claude/skills/sentry-check/SKILL.md` L68: 手で作る例に「base がタグに固定されたもの」が残っているが、`44d7a035d8` でタグ自動追従になったため「サーバーの版に当たるタグが fork に無いもの」などに直す。
  4. `.claude/addf/plans/0010-variant-telemetry-and-update-tickets.md` L134（項目 2 の表 D. 対象外）: 「Misskey 以外の実装（Sharkey・Cluckey など）、ソース非公開」を「除外の一覧に入れ、次から報告しない」としているが、同プラン L58・L64（Sharkey・Cluckey は対象に含めて手で作る、ソース非公開は公開待ちとして報告する）と矛盾している。注記で現行の扱いに合わせる。

---

## 問題なかった点（確認済み）

- **オーナーの最近の個別判断の反映**: pnpm install スクリプトの監査（`npm pack` で展開のみして読む）、タグの自動追従、`comfy.social` のような対象外判断（`ignore.json` への追加）をオーナーに回すこと、Cluckey は Sentry にエラー（版の不一致を含む）が上がってきたときだけ作り直すこと、非公開ソースを合成して作らないこと、はいずれも意図どおり反映されている。
- **非対話実行（`claude -p`）の誤認防止**: `CLAUDE.repo.md` L236 で「オーナーに回すもの」を `claude-desktop-send` で送らない（了承と取り違えないため）とする線引きは適切。
- **作業場所の隔離**: `variant-watch/SKILL.md` の片付け手順で、`lock acquire`・`origin/2.0` からの detach worktree・`MISSRIRICA_VW_HOME` の分離を明記しており、共有チェックアウトや持ち越し全体の巻き込みを防ぐ設計になっている。
