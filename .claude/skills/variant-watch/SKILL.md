---
name: variant-watch
description: Sentry の版の不一致（[版の不一致] 同梱されていないサーバーのバージョン）から、フォーク・バージョン（frontend variant）の作り直し・本家の新しいタグ・新しい fork の追加・確かめ・OTA の production への配信までを、node script/variant-watch/run.mjs 1 本で完走させる（Plan 0010）。毎日 13:00 にスケジュールタスクから「/variant-watch を実行して」と頼まれたとき、版の不一致にまとめて対応したいとき、前の実行の衝突待ち・失敗の続きを片付けるときに使う。
---

# variant-watch（フォーク・バージョンの定時更新）

`node script/variant-watch/run.mjs` が、版の不一致の収集 → 分類 → 統合とビルド → 確かめ → fork への push → 2.0 へのコミット →
OTA（各プラットフォームの最新のストアの版向け、production）→ `/check` での確認 → 報告までを進める。
Claude の仕事は、スクリプトを実行し、**統合の衝突を解くこと**と、**報告を読んでオーナーに伝えること**の 2 つだけ。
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

## 衝突を解く（終了コード 3）

出力に、作業場所（`../missRirica-client-wt-variant-watch/misskey`、ブランチ `vw/ririca-main-<flavor>`）と衝突したファイルが出る。

1. 衝突したファイルを、**見本の `origin/ririca-main-<flavor>`（前の統合の解き方）**を見ながら解く。`git -C <作業場所> show origin/ririca-main-<flavor>:<ファイル>` で見本を読む。
   解き方の傾向は add-frontend-variant スキルの「統合が止まったとき」と、knowhow の variant まわりの記事にある
2. 衝突の印（`<<<<<<<`）を全部消したら `node script/variant-watch/run.mjs continue`。解き方を rerere に記録して統合からやり直し、続きを進める
3. 解けない・解き方に自信がないときは `node script/variant-watch/run.mjs skip <flavor> --reason <理由>`。その variant だけ見送り、ほかは完走させる
4. どちらもせずに 12 時間たつと、次の `run` が作業場所を戻して最初からやり直す

手直しコミット（旧 `ririca-main-<flavor>` の「Version updated to:」より後。io のメール未設定バナーなど）の積み直しで衝突したときも同じ手順でよい。

## 確認が必要なもの（スクリプトが自動で見送るもの）

報告に「確認が必要」と出たものは、オーナーに何をすれば進むかを伝える（Plan 0010 の定義）。

- 新しい fork で、ソースが見つからない・tarball だけ・ライセンスが AGPL と確かめられない・push の保護に当たった
- 判定の規則を足すと、ほかのサーバーの振り分けが変わる
- base がタグや tarball の控え（`origin/base-<flavor>`）に固定されていて、新しい版の base を人が選ぶ必要がある
- 作った版がサーバーの版と揃わない（サーバーが別のブランチ・タグを使っている）、visitor で開けない
- OTA の版名がシェルの更新（`+ota.<n>.0`）になる＝フォーク・バージョン以外の変更が 2.0 に混ざっている（配らない）
- 同じ variant が 3 回続けて見送りになった（報告に「n 回続けて見送り」と出る）

## 段と、落ちたときの扱い

段: collect → build → verify → push → commit → publish → check → report。段を終えるたびに `~/.cache/missririca-variant-watch/state.json` に書く。

| 落ちた段 | 次の `run` がすること |
|---|---|
| collect・build・verify（push より前） | 作業場所を戻して最初からやり直す（本体の `frontends/` と 2.0 は変わっていない） |
| push の後 | 続きから（commit → publish → check → report） |
| commit の後 | 続きから publish |
| publish の後 | check と報告・後始末だけ |

`node script/variant-watch/run.mjs status` で、鍵・段・作るものの状態を見られる。ログは `~/.cache/missririca-variant-watch/logs/<runId>/`。

## 作業場所（共有のチェックアウトを壊さないため）

- 専用の worktree `../missRirica-client-wt-variant-watch`（ブランチ `variant-watch`）で作業する。いつものチェックアウトには、2.0 の早送り
  （`git merge --ff-only`）と、配り終えた variant を `frontends/` に入れること以外では触らない
- worktree の `misskey/` は、いつもの `misskey/` の git worktree。ref・remote・rerere の記録を共有し、統合ブランチは `vw/ririca-main-<flavor>`
- 作った variant は `frontends.bak/vw-<runId>/staging/` に置き、確かめと OTA は `frontends.bak/vw-<runId>/view/`（`frontends/` へのリンク＋作った variant）で行う。
  前の版は `frontends.bak/vw-<runId>/previous/` に退避し、7 日後に消す
- 対話のセッションが `misskey/` や `frontends/` を長く触るときは、`node script/variant-watch/run.mjs lock acquire --owner <名前>` で鍵を取り、終わったら `lock release` する

## 自動ではしないこと

- 既定の variant（`script/bundled-variants.json` の `default`）とストアの同梱 3 本は変えない
- シェル（`src/`）・ネイティブ・updater のコードは変えない
- Misskey 以外の実装（nodeinfo の software.name が misskey・cherrypick 以外）は除外の一覧（`script/variant-watch/ignore.json`）に足して報告だけ
- 配った版の issue の解決（`npx sentry issue resolve <ID> --in missririca@<版>`）は、次の日以降の `run` が行う（版のイベントが届くまで失敗するため。7 日まで試す）
