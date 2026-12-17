# Plan 0010: Sentry の「版の不一致」から、variant の作り直しと新しい variant の収録を毎日自動で行う

## 実装状況: 未着手

owner_feedback: 待ち
feedback_ask: どこまで自動で配るか・新しい fork の追加も自動にするか・実行する場所と時刻（要オーナー確認 1〜4）
feedback_since: 2026-12-18

> 出典: 2026-12-01 起案の「variant ミスマッチ報告の自動収集と同梱更新チケットの自動起票」を、2026-12-18 のオーナーの依頼
> 「Sentry からの版の不一致を発見して 1 日に 1 回程度 variant を更新・新規 variant の収録を自動化したい」で書き直した。
> 旧版の項目 1・2（シェルからの報告の収集・集計）は Sentry の版の不一致の報告（Plan 0013）で置き換え済み。
> 旧版の項目 3（チケットの起票）は、チケットを経ずに作り直しまで自動で行う形に置き換えた。旧版の本文は git の履歴にある。

## 関連 Plan

- [Plan 0024: 版名を 2 段の番号にし、案内と更新ログを分ける](0024-shell-and-variant-versioning.md) — **前提**。0024 が無いと、毎日の variant だけの OTA のたびに利用者へ「アプリを更新しました」が出る。画面の更新ログの自動生成もここで使う
- [Plan 0023: ririca の機能ブランチのまとめ直し](0023-squash-ririca-feature-branches.md) — 統合の衝突が減り、自動の作り直しが止まりにくくなる（必須ではない）
- [Plan 0018: Cluckey への対応](0018-cluckey-variant.md) — Misskey 以外の実装は自動の対象外。除外の一覧に入れる
- [Plan 0009: マルチ frontend 同梱](done/0009-multi-frontend-variants.md)・[Plan 0017: ライブアップデート](done/0017-self-hosted-live-update.md)・[Plan 0019: 初回ログインで fork を取得](done/0019-first-login-fork-via-ota.md) — variant の統合・配信・判定の規則の仕組みの元

## 目的

利用者のサーバーが新しい版に上がった・新しい fork のサーバーが使われ始めた、を Sentry の「版の不一致」から毎日拾い、
variant の作り直し・追加・判定の規則の更新・OTA の配信（の手前）までを自動で行う。いまは Sentry チェックのたびに人が判断して手で作っている。

## 現状の挙動

- 端末は、接続先のサーバーの版に合う variant が手元にも OTA のカタログにも無いとき、Sentry に `[版の不一致] 同梱されていないサーバーのバージョン`（level warning）を送る。
  タグ `server_host`・`server_version`・`variant`（実際に開いた variant）が付く
- 対応は手作業: Sentry チェック（オーナーの依頼か、スケジュールタスク `missririca-sentry-watch`。読むだけで、版の不一致は「作り直しの候補」として報告するだけ）→
  サブエージェントで variant を作り直す・足す（add-frontend-variant スキル）→ fork へ push → build:shell → オーナーの了承 → OTA → 次の日に Sentry の issue を `--in` で解決
- 2026-12-13〜12-17 の 5 日間で、io の版上げ（mhq.3u・3v・3w・4a）、本家 2026.12.0、tempura 2.0.30、MISTEMS.126・127、kakurega、azkey・sushi・nala・ltn・type4ny・cherrypick・hataskey の追加など、
  ほぼ毎日この作業をしている。io は数日ごとに版が上がる
- 統合で手で解いた衝突は rerere に記録されるので、同じ fork の作り直しは自動で通ることが多い。新しい fork・大きく離れた版では手で解く必要がある

## 変更内容（項目）

### 項目 1: 版の不一致を拾って分類する（読むだけ）

- **対象**: `script/variant-watch/`（新規。node のスクリプトと純関数）、`test/shell/` または `test/script/`
- `npx sentry` で、前回の実行以降に届いた版の不一致の issue とイベントを取り、`server_host`・`server_version` ごとにまとめる
- サーバーごとに `/api/meta` を取り（公開の API）、`version`・`repositoryUrl`・`providesTarball` を得る。端末の報告は数日前の版のことがあるので、判断はいまの meta で行う
- 判定の規則（`script/variant-rules.json`）と `script/flavors.json` の今の variant の版と比べ、次のどれかに分ける（純関数でテストする）:

  | 分類 | 例 | 次の段 |
  |---|---|---|
  | A. 既知の fork の新しい版 | io の mhq.4a → 4b、MISTEMS.127 → 128 | 作り直し（項目 2） |
  | B. 本家の新しいタグ | 2026.12.0 → 2027.1.0 | 本家のタグの variant を足す（項目 2） |
  | C. 新しい fork | 版に知らない接尾辞・repositoryUrl が本家以外 | ソースを探して追加（項目 3） |
  | D. 対象外 | Misskey 以外の実装（Sharkey・Cluckey など）、ソース非公開、Go などの別実装 | 除外の一覧に入れ、次から報告しない |
  | E. 対応しなくてよい | 本家の古い版で、近い版の variant で正常に動いている | 記録だけ |
  | F. もう直っている | いまの meta の版に合う variant が既にある（OTA を取り込んでいない端末の報告） | 記録だけ |

- 除外の一覧は `script/variant-watch/ignore.json`（サーバーまたは repositoryUrl ごとに理由と日付）。人が足し引きする
- 結果は `~/.cache/missririca-variant-watch/<日付>.json` に残す（次の段と報告の入力）

### 項目 2: 既知の variant の作り直しと、本家のタグの追加

- **対象**: `script/build-frontend-flavor.sh`・`build-all-flavors.sh`・`script/flavors.json`・`script/variant-rules.json`、自動実行の手順書（項目 5）
- A は、その fork の参照（ブランチ・タグ）を fetch して、いまの meta の版に当たるコミットで作り直す。B は本家のタグで新しい variant を足す
- 統合は今の手順（cherry-pick + rerere + `resolve-flavor.py`）。**衝突が残ったら、Claude が旧統合ブランチ（`origin/ririca-main-<flavor>`）を見本に解く**（今の手作業と同じ）。
  解けなかった・ビルドが通らなかったら、その variant は見送り、理由と止まった場所を報告する（ほかの variant は続ける）
- 個別の手直し（io のメールのバナー・minimize など、`flavors.json` の注記にあるもの）を積み直す
- 1 回の実行で作り直す variant の数に上限を付ける（例 4 本。ビルドは 1 本 10〜20 分かかる）。残りは次の日に回す

### 項目 3: 新しい fork の追加

- C は、`repositoryUrl`（GitHub・Gitea など）か `providesTarball` の tarball からソースを探す（add-frontend-variant スキルの「0. ソースを探す」）
- 見つかり、ライセンスが本家と同じ AGPL で、統合とビルドが通れば variant を足す。判定の規則（版の接尾辞か repositoryUrl）とテストも足す
- 次のときは止めて報告する: ソースが見つからない、版に合うコミット・タグが無い、push の保護（履歴に秘密の値。type4ny の例）に当たった、統合が解けない。
  push の保護に当たったときは、先頭のツリーだけの 1 コミットを本家の上に置く方式（ltn・type4ny と同じ）を提案に書く
- 追加まで自動で行うかは要オーナー確認 2

### 項目 4: 確かめる

- `npm test`（判定の規則のテスト）・`npm run lint`・`npm run build:shell` が通ること
- 作った variant を、実際のサーバーに visitor で開いて確かめる（Playwright。`#misskey_app` に中身ができる・起動エラーの画面が出ない・
  手元の版とサーバーの版が一致する）。今の手作業で visitor の起動を見ているのと同じ
- 確かめられなかった variant は配らない

### 項目 5: 配る・知らせる・後始末

- fork の `ririca-main-<flavor>`・`base-<flavor>` を push（今の決まりどおり force push）。このリポジトリには `script/` の変更と CHANGELOG（Plan 0024 の画面の更新ログ）をコミットする
- OTA を各プラットフォームの最新のストアの版向けに出す（CLAUDE.repo.md「OTA を配る相手」）。beta か production かは要オーナー確認 1
- 報告は slack-send スキルで Slack に送る: 作り直した・足した variant、見送ったものと理由、除外に入れる候補、オーナーの判断が要るもの。
  production に出していなければ、出すためのコマンドを 1 行で添える
- 次の日の実行の最初に、前日に配った版のイベントが届いていれば、対応した版の不一致の issue を `npx sentry issue resolve <ID> --in missririca@<版>` で解決する
- `Progress.md` の日記に 1 行残す（自動の実行と分かる見出しで）

### 項目 6: 自動で動かす仕組み

- **実行**: このマシンのスケジュールタスク（`~/.claude/scheduled-tasks/`、Claude Code が動く）。1 日 1 回、深夜（例 4:00）。手順は項目 1〜5 をまとめた手順書をタスクのプロンプトにする。
  分類と検証は決まった処理なので node のスクリプトにし、衝突の解決・ソース探し・判断の要る報告を Claude が受け持つ
- **作業場所**: 対話のセッションとぶつからないよう、専用の worktree（例 `../missRirica-client-wt-variant-watch`、ブランチ `auto/variant-watch`）と、その中の `misskey/` を使う。
  `frontends/` は本体と共有する（ota/2.0.2-2.0.3 の worktree と同じシンボリックリンクの方式）か、別に持つかを決める（容量 vs 衝突）
- **ぶつからないための鍵**: `~/.cache/missririca-variant-watch/lock`。自動の実行は鍵を取ってから始め、取れなければその日は休む。
  対話のセッションで `misskey/` の統合・ビルド・`ota-publish.mjs` を使うときも同じ鍵を見る（CLAUDE.repo.md に書く。「配信のスクリプトを同時に 2 つ動かさない」の決まりの延長）
- **成果の取り込み**: 自動の worktree でのコミットは `auto/variant-watch` に積み、`2.0` へは fast-forward で入れる。`2.0` が先に進んでいたら rebase してから入れ、衝突したら止めて報告する
- **権限**: 無人で動くので、使うコマンドを許可のルールに入れておく必要がある（`fish script/build-*.sh`、`git -C misskey push -f origin ririca-main-*`、`node script/ota-publish.mjs *`、`npx sentry *` など）。
  力づくの push と配信はパーミッションのクラシファイアに止められた実績があるので、止められたらその段で止めて報告する（別の書き方で回避しない）
- **マシンが眠っていたとき**: その日は動かない。次の実行で前回以降の分をまとめて拾う
- 既存の `missririca-sentry-watch`（読むだけの監視）はそのまま残し、版の不一致は「自動の作り直しに任せた」とだけ書くように直す

### 項目 7: 文書

- CLAUDE.repo.md（Sentry チェックの進め方の「版の不一致」の項・自動の実行と鍵）、add-frontend-variant スキル（自動の実行から呼ぶ前提の手順）、knowhow に自動化の落とし穴

## 影響範囲

- 新しいスクリプト（`script/variant-watch/`）・スケジュールタスク・worktree・許可のルール（オーナーの設定。Claude は編集しない）
- fork（misskey4ririca）への push の頻度が上がる
- OTA の配信が毎日になりうる。Plan 0024 が無いと利用者に毎日「アプリを更新しました」が出るので、**0024 を先に入れる**
- `frontends/` と `misskey/` の容量（worktree を分けると増える）

## テスト方針

- 分類の純関数のテスト: 項目 1 の表の A〜F それぞれの例（io の版上げ、本家の新しいタグ、知らない接尾辞、Sharkey、古い本家、もう直っているもの）。
  過去の実例（2026-12-13〜12-17 の Sentry の版の不一致）を入力にして、実際に人が取った対応と一致するかを見る
- 1 回目は**読むだけのモード**（`--dry-run`。分類と「何を作るか」の報告まで）で数日動かし、判断が人の判断と合うかをオーナーと確かめる
- 2 回目以降、作り直しまで（配信なし）→ beta まで → オーナーの判断で production まで、と段を上げる
- 鍵: 対話のセッションが鍵を持っているときに自動の実行が休むこと

## 破壊的変更の許容範囲

- なし（新しい仕組みを足す。既存の手作業の手順はそのまま使える）

## 要オーナー確認

1. **どこまで自動で配るか**:
   (a) beta まで自動で出し、production はオーナーの一言（Slack の報告に添えたコマンド）で出す（推奨。数週間、判断が合うのを確かめてから (b) を検討）
   (b) 確かめ（項目 4）が通れば production まで自動
   (c) 作り直しまで自動で、配信は手で
2. **新しい fork の追加も自動にするか**:
   (a) ソースが見つかり、AGPL で、統合と確かめが通れば自動で足す（推奨。「版の不一致を見かけたら variant を積極的に足す」の方針どおり）
   (b) ソース探しと統合の試しまでで、追加はオーナーの確認を待つ
3. **実行する場所と時刻**: このマシンのスケジュールタスクで、毎日 4:00 ごろ（推奨）。ほかの時刻・頻度にするか
4. **作業場所**: 専用の worktree で、`frontends/` は本体と共有する（推奨。容量を増やさない。鍵でぶつからないようにする）か、別に持つか
5. **報告の Slack のチャンネル**

## 完了条件

- [ ] 分類の純関数のテストが通り、2026-12-13〜12-17 の実例で人の判断と一致する
- [ ] 読むだけのモードで 3 日以上動き、報告がオーナーの判断と合っている <!-- human-judgment -->
- [ ] 既知の fork の版上げ（io など）を、無人で作り直し・確かめ・（要オーナー確認 1 の段まで）配信できた
- [ ] 新しい fork を（要オーナー確認 2 の形で）足せた、または止まった理由が報告された
- [ ] 対話のセッションと同時に動いたとき、鍵でぶつからなかった
- [ ] 前日に配った版で、対応した版の不一致の issue が自動で解決された
- [ ] CLAUDE.repo.md・スキル・knowhow が新しい運用になっている

## AI 実装時間見積もり

2〜3 セッション（分類のスクリプトとテストで 1、作り直し・検証・配信の手順書とスケジュールタスクで 1、読むだけのモードの試運転と段の引き上げで 1。試運転の日数は別）。
