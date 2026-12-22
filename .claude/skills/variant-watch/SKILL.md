---
name: variant-watch
description: Sentry の版の不一致（[版の不一致] 同梱されていないサーバーのバージョン）から、フォーク・バージョン（frontend variant）の作り直し・本家の新しいタグ・新しい fork の追加・確かめ・OTA の production への配信までを、node script/variant-watch/run.mjs 1 本で完走させる（Plan 0010）。毎日 13:00 にスケジュールタスクから「/variant-watch を実行して」と頼まれたとき、版の不一致にまとめて対応したいとき、前の実行の衝突待ち・失敗の続きを片付けるときに使う。
---

# variant-watch（フォーク・バージョンの定時更新）

`node script/variant-watch/run.mjs` が、版の不一致の収集 → 分類 → 統合とビルド → 確かめ → fork への push → 2.0 へのコミット →
OTA（各プラットフォームの最新のストアの版向け、production）→ `/check` での確認 → 報告までを進める。
Claude の仕事は、スクリプトを実行し、**統合の衝突を解くこと**と、**報告を読んでオーナーに伝えること**の 2 つだけである。
オーナーの方針で、下の「確認が必要なもの」以外は確認なしで production まで出す。

## 実行する

1. `node script/variant-watch/run.mjs run` を **background で**実行し、出力はタスクの出力ファイルで読む（`| tail` でつながない。終了コードを隠すため）
   - 始める前の確認（preflight）で止まったら、何も変わっていない。出力の × の行（例: Sentry の認証切れ）をオーナーに伝える
     （認証はオーナーが通し直す。Claude はトークンを扱わない）
2. 終了コードで分ける
   - **0**: 完了。報告（標準出力と `~/.cache/missririca-variant-watch/reports/<runId>.txt`）は Slack の #times-riin にも送られている。要点をオーナーに伝える
   - **1**: 失敗。報告の「止まった」「失敗」の行を読み、原因をオーナーに伝える。push より前の失敗は作業場所が戻っている。push の後の失敗は、次の `run` が続きから進める
   - **2**: 鍵が取られている（ほかの実行・対話のセッションが作業中）。持ち主を `status` で確かめて伝える。12 時間を超えていたら放置された作業の可能性がある
   - **3**: 統合の衝突。下の「衝突を解く」へ

試すだけなら `run --dry-run`（版の不一致を拾って分類し、作るものを決めるところまで。外には何も出さない）。
1 本だけ作って確かめるなら `run --dry-run --try-build <flavor>`（成果物は `frontends.bak/vw-<runId>/` に置き、本体の `frontends/` には入れず、終わったら消す）。
前の本番の実行の続き（衝突の解決待ち・push 後の再開・配信待ち）が残っているときは、試しの実行は作業場所を戻さないよう**終了コード 2 で断られる**。`status` で確かめてから本番の `run`・`continue`・`skip` で片付ける。

## コマンドと指定

| コマンド | すること |
|---|---|
| `run` | いつもの実行（preflight → 鍵 → 前の実行の再開か巻き戻し → collect … report） |
| `run --dry-run [--try-build <flavor>]` | 試しの実行（上の段落） |
| `continue` | 衝突を解いたあとに続ける。衝突の印（`<<<<<<<`）が残っていれば何もせず終了コード 3 |
| `skip <flavor> --reason <理由>` | 衝突した variant を見送って続ける |
| `abort` | 実行を取りやめて作業場所を戻す。fork への push の後は取りやめない（`run` で続きから進める） |
| `status` | 鍵・段・作るもの・持ち越し（見送り・確認待ち・失敗・次の実行へ）の状態を出す |
| `preflight` | 始める前の確認だけを行う（何も変えない） |
| `lock acquire\|release\|status --owner <名前>` | 対話のセッションが鍵を取る・外す（下の「作業場所」） |

`run` の指定は次のとおりである。

- `--max-builds <n>`: 1 回で作る variant の数の上限（既定は上限なし）
- `--since <7d|ISO の日時>`: この時刻以降に届いた版の不一致を読む（既定は前回の実行の時刻。初回は 7 日前）
- `--no-slack`: Slack に送らない（報告は標準出力と `reports/` に残る）
- `--worktree <dir>`: 作業場所の worktree（既定 `../missRirica-client-wt-variant-watch`）

1 回の実行の上限は時間だけで、3 時間までである（2026-12-20 から。それまでは 4 本までの上限もあった）。その日に更新が入ったフォークは報告の多い順に全部作り、1 回の OTA にまとめて配る。3 時間を超えたら、そのあとのものは作り始めずに「次の実行へ」として次の日に回し、完成しているものだけを配る。ビルドは実測で 1 本 1〜5 分なので、ふつうは全部入る。

preflight は次を確かめ、1 つでも駄目なら何も変えずに終わる: 道具（git・fish・pnpm・jq・python3・bun）、Chrome、Sentry の認証、GitHub（fork と 2.0 への push）、
Slack の送り口、OTA の鍵と管理 API のトークン、更新サーバーの管理 API（ストアの版）、ディスクの空き（30GB 以上）、鍵、worktree とその `misskey/` が綺麗か、origin/2.0。

## 衝突を解く（終了コード 3）

出力に、作業場所（`../missRirica-client-wt-variant-watch/misskey`、ブランチ `vw/ririca-main-<flavor>`）と衝突したファイルが出る。

1. 衝突したファイルを、**見本の `origin/ririca-main-<flavor>`（前の統合の解き方）**を見ながら解く。`git -C <作業場所> show origin/ririca-main-<flavor>:<ファイル>` で見本を読む。
   解き方の傾向は add-frontend-variant スキルの「統合が止まったとき」と、knowhow の variant まわりの記事にある
2. 衝突の印（`<<<<<<<`）を全部消したら `node script/variant-watch/run.mjs continue`。解き方を rerere に記録して統合からやり直し、続きを進める
3. 解けない・解き方に自信がないときは `node script/variant-watch/run.mjs skip <flavor> --reason <理由>`。その variant だけ見送り、ほかは完走させる
4. どちらもせずに 12 時間たつと、次の `run` が作業場所を戻して最初からやり直す

手直しコミット（旧 `ririca-main-<flavor>` の「Version updated to:」より後。io のメール未設定バナーなど）の積み直しで衝突したときも同じ手順でよい。

手直しコミットに、package.json の version を固定の値に書き換えるものを入れない。作り直しで古い値が積み直され、「作った版がサーバーと違う」で確認が必要になる。
fork がサーバーのビルドで版にコミット数を埋め込む（hanami の `-hanami.<コミット数>`）ときは、`script/flavors.json` の `versionFromCommitCount` で
統合のたびに数え直す（書き方は add-frontend-variant スキルの「4. シェル側の配線」）。報告に「手直しコミット（…）が版を固定の値に書き換えていないか」と出たら、
その手直しを旧統合ブランチから外し（`git -C misskey push --force-with-lease=refs/heads/ririca-main-<flavor>:<今の位置> origin <その手直しの親>:refs/heads/ririca-main-<flavor>`。
手直しが統合ブランチの先頭にあるとき）、この指定に置き換える。

## 確認が必要なもの（スクリプトが自動で見送るもの）

報告に「確認が必要」と出たものは、オーナーに何をすれば進むかを伝える（Plan 0010 の「確認が必要なもの」と同じ一覧）。

- 新しい fork で、ソースが見つからない・ソースが tarball だけ・版の接尾辞から判定の規則を作れない・variant の名前を決められない・ライセンスが AGPL と確かめられない
- fork のソースが本家に対して、依存・ビルドの入口（package.json の scripts と依存、pnpm-lock.yaml、pnpm-workspace.yaml、.npmrc、`*.config.*`、`scripts/`、`patches/` など）を変えている（新しい fork）。
  既知の variant では、前回のビルドの base（`origin/base-<flavor>`）からその変更が増えた
- fork のソースの frozen-lockfile の install が失敗した（`--dangerously-allow-all-builds` で入れ直さない）
- base がタグや tarball の控え（`origin/base-<flavor>`）に固定されていて、新しい版の base を人が選ぶ必要がある
- 前の統合ブランチ（`origin/ririca-main-<flavor>`）に「Version updated to:」の印が無く、手直しを積み直せるか分からない
- 判定の規則や本家のタグを足すと、ほかのサーバーの振り分け（近い版への落ち方を含む）が変わる
- 既定の variant（`script/bundled-variants.json` の `default`）を変える必要がある（`default` が無いのに本家のタグを足す場合を含む）
- 作った版がサーバーの版と揃わない、visitor で開けない、npm test・lint・build:shell が通らない
- fork への push が GitHub の push の保護に当たった、または作っているあいだに別の手で更新された（`--force-with-lease` が外れた）
- 同じ variant が 3 回続けて見送りになった（報告に「n 回続けて見送り」と出る）

### 確認が必要を外す（依存・ビルドの入口の変更）

「依存・ビルドの入口の変更が増えた」「fork が本家に対して依存・ビルドの入口を変えている」は、中身を人が確かめてから外す。

1. 報告に出た項目の差分を全部読む。既知の variant は `git -C misskey diff origin/base-<flavor> <新しい commit> -- <項目>`、新しい fork は本家のタグとの差分。
   新しい commit は `git -C misskey fetch --no-tags <remote> <branch>` のあとの `refs/remotes/<flavor の base>`（`script/flavors.json`）。zsh では `"${sha}:<path>"` と波括弧で書く（`$sha:s…` が置換の修飾子になる）
2. 見る観点: ビルド時に動くコード（`scripts/`・`*.config.*`・package.json の scripts）にネットワークへの送信・秘密の読み出し・リポジトリの外への書き込みが無いか。
   足された・上がった依存は名前・版・入手元（npm レジストリ以外の git・tarball の URL でないか）、lockfile の integrity が `npm view <名前>@<版> dist.integrity` と一致するか、本家の同じ版の lockfile にもあるか。
   frontend の依存は画面に入るので、何に使われているか（`git grep <名前> <commit> -- packages/frontend/src`）も見る。怪しければ外さずにオーナーへ報告する
3. 問題が無ければ `script/variant-watch/reviewed-bases.json` の `entries` に `{ "flavor", "commit"（40 桁）, "date", "reason" }` を足す。
   `lib/trust.mjs` は、この commit と同じ中身の項目を数えない（そこからの増分だけを数える）。fork がさらに入口を変えれば、また確認が必要になる。手元に無い commit（fork が履歴を書き換えた）は使われない
4. `npm test`・`npm run lint` を通してコミットし、`git push origin 2.0`（variant-watch は origin/2.0 を土台にする）。次の `run` で、history.json の持ち越しから候補に戻る

次の 2 つは「配信待ち」として残り、次の `run` がその段からやり直す（毎回報告に出る）。

- OTA の版名がシェルの更新（`+ota.<n>.0`）になる＝フォーク・バージョン以外の変更が 2.0 に混ざっている。配らない。シェルの更新を出したあとの実行で配られる
- `/check` で新しい版を確かめられない。`frontends/` への入れ替えと Sentry の解決の予約はしない

見送り・確認待ち・失敗・次の実行へのものは `~/.cache/missririca-variant-watch/history.json` に持ち越され、新しい版の不一致が届かなくても次の実行の候補に戻る。

## 段と、落ちたときの扱い

段: collect → build → verify → push → commit → publish → check → report。段を終えるたびに `~/.cache/missririca-variant-watch/state.json` に書く。

| 落ちた段 | 次の `run` がすること |
|---|---|
| collect・build・verify（push より前） | 作業場所を戻して最初からやり直す（本体の `frontends/` と 2.0 は変わっていない） |
| push の途中（fork へ push 済みの variant がある） | push の段から続ける（push 済みのものは飛ばす） |
| push の後 | 続きから（commit → publish → check → report） |
| commit の後 | 続きから publish |
| publish の途中 | 配れた native は記録済み。残りの native は、`/check` の production がもう予定の版なら配らずに進む |
| publish の後 | check と報告・後始末だけ |
| 配信待ち（シェルの更新・`/check` が NG） | publish か check からやり直す |

`node script/variant-watch/run.mjs status` で、鍵・段・作るものの状態を見られる。ログは `~/.cache/missririca-variant-watch/logs/<runId>/`。

## 作業場所（共有のチェックアウトを壊さないため）

- 専用の worktree `../missRirica-client-wt-variant-watch`（ブランチ `variant-watch`）で作業する。土台は常に `origin/2.0` で、
  コミットは origin/2.0 の上に実行の分だけを積んで push する。いつものチェックアウトには、2.0 の早送り（`git merge --ff-only`）と、
  配り終えた variant を `frontends/` に入れること以外では触らない
- 早送りは、いつものチェックアウトが 2.0 で、作業ツリーが綺麗で、手元の 2.0 が origin/2.0 より後ろのときだけ行う。手元の 2.0 に未 push のコミットがある・
  2.0 以外をチェックアウトしている・変更があるときは動かさず、報告に「手元の 2.0 を揃えたら取り込める」と出る
- fork への push は、作り始めたときに読んだ origin の位置で `--force-with-lease` する。いつもの `misskey/` の `ririca-main-<flavor>` は、
  手元のブランチが fork の前の位置と同じときだけ新しい統合に合わせる
- worktree の `misskey/` は、いつもの `misskey/` の git worktree。ref・remote・rerere の記録を共有し、統合ブランチは `vw/ririca-main-<flavor>`
- 作った variant は `frontends.bak/vw-<runId>/staging/` に置き、確かめと OTA は `frontends.bak/vw-<runId>/view/`（`frontends/` へのリンク＋作った variant）で行う。
  前の版は `frontends.bak/vw-<runId>/previous/` に退避し、7 日後に消す
- 対話のセッションが `misskey/` や `frontends/` を長く触るときは、`node script/variant-watch/run.mjs lock acquire --owner <名前>` で鍵を取り、終わったら `lock release` する

## 自動ではしないこと

- 既定の variant（`script/bundled-variants.json` の `default`）とストアの同梱 3 本は変えない
- シェル（`src/`）・ネイティブ・updater のコードは変えない
- Sharkey・Calckey 系（nodeinfo の software.name が sharkey・calckey・firefish・cluckey）は variant を作る対象だが、`ririca/*` がそのまま当たるとは限らないので、
  自動では作らず「確認が必要」として見送る。手で作る（Calckey 系は `node script/build-calckey-flavor.mjs <flavor> --integrate`）
- それ以外の Misskey でない実装は除外の一覧（`script/variant-watch/ignore.json`）に足して報告だけにする
- 配った版の issue の解決（`npx sentry issue resolve <ID> --in missririca@<版>`）は、次の日以降の `run` が行う（版のイベントが届くまで失敗するため。7 日まで試し、
  それでも解決できなければ報告に「解決をあきらめた」と出る）。1 つの issue が複数の variant に関わるときは、全部配れたときだけ解決する
