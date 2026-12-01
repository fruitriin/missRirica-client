# 進捗表

## 運用ルール

### タスク開始時
1. `.claude/addf/Feedback.md` を読み、前回の改善アクションで未対応のものがあれば考慮する
2. 以下の手順で Markdown チェックリストを作成する
   1. 1ショットで作業できる範囲にサブタスクを分割する
   2. 並行作業できる粒度でさらに分割する
   3. 各サブタスクにテスト作成・統合テスト・Lint・ビルドが必要か検討し、必要なら追加する
   4. 必要に応じて 2.1〜2.3 を再帰的に適用する

### 作業中
3. サブタスク着手時に `- [x]` でチェックしていく。並列可能なタスクはコンテナオーケストレーションを利用する
   - Plan の曖昧さで確信が持てないときは CLAUDE.md「迷ったときの作法（7割共有原則）」に従う（閾値割れなら `.claude/addf/Questions.md` に質問を置いてタスクを切り替える）
   - 長大なタスクでは、サブタスク完了時点でブランチ `checkpoint/<phase>-<N>` を切ってよい。別方針を試すときは checkpoint から `alt/` を分岐する
3.5. **日記を書く（代替わり引き継ぎ）**（「3.5」は後続の番号参照を壊さないための意図的な枝番）: resume・compaction・`/loop` の次イテレーションで起きる「小さな代替わり」のたびに、次の代の自分（同僚でもあり、寝て起きたあとの自分でもある）が状況に入れるよう、タスクの「#### 日記」セクションにエントリーを書く
   - **書くタイミング**: サブタスク完了時 / 重要な判断をした直後 / 計画を変更したとき / コンテキストが長くなり compaction を予感したとき
   - **書式（4項目）**（時刻 HH:MM は省略可）:
     ```
     ##### YYYY-MM-DD HH:MM — <出来事の一行>
     **やったこと**: <完了した作業と判断の要約>
     **今の見立て**: <現状認識。確信度があれば記す>
     **次の自分へ**: <次に着手すべきこと・先に確認すべきこと>
     **気になっていること**: <未解決の不確実性・前提・違和感。なければ「なし」>
     ```
   - 「日記」という語彙の意図（「遺書」を使わない理由）は `.claude/addf/guides/development-process.md` 参照
   - ブランチ checkpoint が「何がコミットされたか（事実）」を残すのに対し、日記は「なぜそうしたか・次に何を考えていたか（文脈）」を残す。両方で前任者の靴に履き替えられる
   - 日記の自動生成フックは導入しない。書くこと自体が思考の整理であり、次の自分への手紙として人格を持って書く
   - **コンテキスト満杯時の指針**（Plan 0041 の「満杯時の出口」教義）: コンテキスト残量が少ないことを理由にループを止めない・タスク着手を控えない。auto-compact は harness が上限接近時に自動発動し、`post-compact-recovery.sh` と日記が受け止める。エージェントの仕事は止まらないこと。残量少時は**復帰容易性の高いタスク**（進捗がファイル差分に現れる・サブタスクの刻みが小さい）を優先し、**未コミットの大きな途中状態を長時間抱える one-shot 級タスクは残量少時に着手しない**。進捗の外部化（こまめなコミット・チェックリスト更新・日記）を通常より密に刻む
4. 実装フェーズの最終サブタスク完了時、以下の知見を `/addf-knowhow` で記録する（既存 knowhow の更新も含む）:
   - **コーディング知見**: 実装中に発見した再利用可能なパターン、落とし穴、技術的判断とその根拠
   - **分かれ道の目印**: 差し戻し・やり直し・想定外の判断が発生したサブタスクがあれば、使用したスキルの `.exp.md`「🔀 分かれ道の目印」にも追記する（書式: `.claude/addf/templates/ExperienceTemplate.md`。失敗の告白ではなく、意思決定が枝分かれしたポイントと次に同じ分岐に立ったときの選び方を道標として書く）

### エージェント起動時の共通ルール
- エージェントチーム（TeamCreate）やサブエージェント（Agent）を作成するとき、各エージェントへのプロンプトに **最初に `/addf-knowhow-index` を実行する** よう指示を含めること
- これにより各エージェントがプロジェクトの知見ベースを把握した状態で作業を開始できる

### タスク完了時 — 品質検証

4. プロジェクトのビルド・Lint・テストコマンドを実行する
   - **失敗した場合 → 実装に差し戻す**。原因分析 → 修正 → 再実行
5. `addf-code-review-agent` でコードレビューを実施する
   - 通常タスクは単体（ペルソナなし）で起動する
   - **マイルストーン・リリース直前・`mode: critical` 宣言時・unattended 自走時（`/addf-mode unattended`）**は、ペルソナ並列（視点ずらしレビュー）を起動する。起動前に `.claude/agents/addf-code-review-agent.md` を読み、ペルソナ定義に従うこと
   - ペルソナ並列の集約: 同一箇所・同一原因の指摘は1件にまとめてペルソナを列挙する。**2ペルソナ以上が独立に指摘した項目は重要度を1段上げる**（コンセンサス補正）
   - **ドキュメント変更を含むタスクでは `addf-doc-review-agent` も起動する**（ドキュメントドリフト検出）。起動条件: `git diff` に `*.md` 変更・`docs/` 配下変更・`.claude/commands/` や `.claude/agents/` の定義変更のいずれかが含まれる場合。起動判断はメインエージェント側で行い、条件を満たさなければスキップしてよい。エージェントの詳細は `.claude/agents/addf-doc-review-agent.md` を参照。**コードレビューと並列でよい**（両者は変更差分の別観点を見るため独立実行できる。集約は起動側で行う）
6. `addf-contribution-agent` で ADD フレームワークへのコントリビューション候補を検出する
7. レビュー指摘・発見への対応（**一次軸: 主題との関係 / 二次軸: クリティカル度**）:
   - **主題に沿うもの → このフェーズ内で対応する**（クリティカル度は問わない）:
     - Plan の意図の延長にある修正・追加・改善は、修正範囲が広くても同一 Plan 内でやりきる
     - レビュー指摘（Critical/High/Medium/Low/Info いずれも）が Plan の主題内なら、
       Critical/High は必修正・Medium 以下は原則修正の順で対応する
   - **主題から外れるもの → 別 Plan に切り出す**（「ついでに見つけてしまった何か」）:
     - 発見されたバグ・改善余地の関心事が現在の Plan と異なるなら、修正せずに新しい
       Plan（`.claude/addf/plans/`）を書き起こして `TODO.md` に追加し、現在の Plan を完了させる
     - **切り出した Plan の優先度はクリティカル度で決める**（二次軸）: 主題外の Critical/High は
       TODO 優先度最上位に置き、次タスクで即着手する（「フェーズ内先送り禁止」の安全性は
       粒度変更後も維持される）
   - **判定に迷ったら「主題外」に倒し、切り出し先の Plan に主題内で扱えなかった理由を残す**
     （後から統合したくなったら次サイクルで判断すればよい）
   - **切り出した Plan の実装ルート**は次サイクルの `/addf-dev` で
     `変更ルート判断表`（`.claude/addf/guides/speculative-development.md` の「変更ルート判断」節）
     に従う（本ルールは「切り出すか否か」、変更ルート判断表は「どう実装するか」の別軸）
   - 修正後、ビルド・Lint・テストを再実行して通過を確認する
8. 品質ゲートで得た知見を `/addf-knowhow` で記録する:
   - **品質ゲート知見**: レビューエージェントが検出したパターン（セキュリティ、コード品質、分離パターン違反等）のうち、他のタスクでも再発しうるもの

#### ノウハウ蓄積

9. 投入されたタスクのPlanに実装完了状況を反映する
10. タスク全体の総括知見を `/addf-knowhow` で記録する:
    - **タスク総括**: 計画と実装のギャップ、想定外だった点、次回同種タスクへの教訓。コーディング・品質ゲートで既に記録した知見と重複しないこと

#### フィードバック記録

11. `.claude/addf/Feedback.md` にPlan, TODO, Progress推進エンジンの問題の記録・改善アクションを追記する。反映済みの項目は削除する
12. `.claude/addf/Feedback.md` にプロジェクト進行上の問題の記録・改善アクションを追記する。反映済みの項目は削除する
13. Progress 推進エンジン自体に関するフィードバック・ノウハウがあれば、テンプレート（`.claude/addf/templates/ProgressTemplate.md`）の改善案を `.claude/addf/Feedback.md` に記録する

#### アーカイブとコミット

14. `.claude/addf/Progresses/YYYY-MM-DD-プラン名.md` にリネームして移動し、`.claude/addf/templates/ProgressTemplate.md` から新規の Progress.md を作成する
15. コミットする

---

## タスク

### 現在のタスク: Plan 0002 — Phase 1 土台の構築

モード: normal × relaxed × balanced（Plan にフロントマター指定なし・デフォルト）

#### サブタスクチェックリスト

- [x] 項目1a: `ririca/instance-origin-decouple` の清書
  - [x] コミットメッセージから内部セッション URL を除去（reword/squash）→ `549eb2a606`
  - [x] 最新 upstream/develop（`db7fd63d2a`）へ rebase（config.ts は upstream 無変更でクリーン）
  - [x] misskey4ririca へ push
- [x] 項目1b: `ririca/standalone-frontend` の実装（U2）→ `309247dd53`
  - [x] SW 登録スキップ（配信オリジン ≠ インスタンスのときだけ return。メタ無しでは挙動不変）
  - [x] locale 同梱 → **fork パッチ不要と判明**: 現 develop は locale をビルド時にインライン化し言語別バンドルとして `/vite/` 相対で配信（boot.js 確認済み）
  - [x] vite の静的バンドル設定 → **不要と判明**: Phase 0 で `/vite/` 相対解決を実証済み
  - [ ] ビルド確認 → 項目2/3 の ririca-main ビルドで兼ねる
  - [x] misskey4ririca へ push
- [x] 項目2: 統合スクリプトの実働確認
  - [x] `ririca-統合.sh` を「存在する機能ブランチのみ」対応に修正（スキップ・空コミット抑止・tag -f）
  - [x] 実行して ririca-main を再生成（develop `db7fd63d2a` + 2ブランチ、`2026.11.1-ririca.0`）し force push
- [ ] 項目3: Capacitor シェル
  - [x] submodule `misskey/` 追加（origin=misskey4ririca @ ririca-main, upstream=misskey-dev。dissociate 済み）
  - [x] Capacitor 7 で iOS/Android プロジェクト生成（iOS は SPM。CLI の小文字化バグを pod シムで回避）
  - [x] ランチャ最小実装（src/shell/ 3ファイル + script/build-shell.mjs が www/ を組み立て）
  - [x] ビルド・Lint コマンド整備、CLAUDE.repo.md「テスト」節更新
  - [x] シミュレータで起動し、ログイン→TL 表示を確認（human-judgment）: misskey.io の visitor 表示に加え、orb-dev-server の dev1 環境（http://dev1.localhost:3080）へ固定管理者トークンでログイン → ホーム TL 表示 → WS ストリーミング（API 投稿のリロードなし反映）まで確認。スクリーンショットは docs/images/phase1-*.png（オーナー確認用に送付済み）。Android の gradle ビルドは未実施（完了条件は iOS または Android のため iOS で充足）
- [x] 品質ゲート（ビルド・Lint・コードレビュー・ドキュメントレビュー・コントリビューション検出）
  - [x] lint / build:shell / iOS ビルド通過
  - [x] コードレビュー: High 1・Medium 6・Low 4 → すべて主題内として修正（統合スクリプトの安全化、ランチャの復帰経路・http 制限、SceneDelegate のコールドスタート URL、fix-capapp-spm の堅牢化、ATS、arm64。fork コミットメッセージも正確化して 309247dd53 に差し替え）
  - [x] ドキュメントレビュー: Warning 5・Suggestion 5 → README 図表・diff-spec U1/U2・検証項目5・スクリプトコメント・CLAUDE.repo.md を修正
  - [x] コントリビューション検出: コード面なし。プロセス面2件は Plan 0004 項目3 と Feedback.md へ
- [x] knowhow 記録（capacitor-7-xcode27-pitfalls.md 新規、misskey-standalone-frontend.md 更新）・Plan 0002 完了反映・TODO 更新・Feedback 追記（INDEX 要 reindex、knowhow 採用漏れ対策）
- [x] Progress アーカイブ・コミット

#### 日記

##### 2026-12-01 — Plan 0002 着手
**やったこと**: Q1 のオーナー回答 (b)（fork 機能ブランチとして保持、upstream PR なし）を Questions.md に反映。現状調査: Phase 0 成果の `ririca/instance-origin-decouple`（コミット `4ed41b6420`、config.ts 2行差分）は worktree `~/workspace/misskey-worktrees/ririca-instance-origin-decouple` にローカルのみ存在。misskey4ririca リモート（missRirica-client では remote 名 `ririca`）には develop / ririca-main のみ。misskey-worktrees 側には misskey4ririca のリモートが未登録。
**今の見立て**: 項目1a は機械的（reword → rebase → push）。ただし Phase 0 ベースは 7月の develop（b51d5ba0a0）なので、最新 develop への rebase で config.ts にコンフリクトの可能性あり。項目1b（U2）が本丸の実装作業。
**次の自分へ**: misskey-worktrees に misskey4ririca のリモートを追加してから項目1a。worktree に `.node-version` の未コミット変更が残っているので中身を見てから扱いを決める。
**気になっていること**: upstream/develop の大幅な進行で U2 の前提（i18n 構造、SW 登録箇所）が 7月時点の調査から変わっている可能性。実装前に現物を確認する。

##### 2026-12-01 — 項目1 完了（機能ブランチ2本を push）
**やったこと**: (1a) `ririca/instance-origin-decouple` を最新 develop `db7fd63d2a` へ rebase し、Claude-Session URL を除去して `549eb2a606` として push。config.ts は upstream 無変更でコンフリクトなし。(1b) `ririca/standalone-frontend` は現物確認の結果、SW 登録ガード（initialize-sw.ts、配信オリジン ≠ `url` なら return）の4行のみで足りると判断し `309247dd53` として push。locale は現 develop がビルド時インライン化＋言語別バンドル（boot.js が `/vite/` 相対 import）で解決済み、vite base 変更も Phase 0 実証より不要。
**今の見立て**: U2 を最小差分（1ファイル4行）に抑えられたのは rebase 運用に大きなプラス。Ririca 文言オーバレイ（ja/en/ko）は使う文言がまだ無いので意図的にスコープ外へ（U3 以降で必要になったら専用ブランチ）。standalone-frontend の型チェック・ビルドは未実施（worktree に node_modules 無し）— 項目2 の ririca-main ビルドで兼ねる。
**次の自分へ**: 項目2 の前提として missRirica-client に submodule `misskey/`（origin=misskey4ririca @ ririca-main, upstream=misskey-dev）を先に追加する（Plan の項目順は 2→3 だがスクリプトが submodule 前提のため）。クローンは `--reference /Users/riin/workspace/misskey-worktrees/misskey` で高速化し、dissociate しておく（alternates 依存を残さない）。統合スクリプトの修正点: 存在しないブランチのスキップ、変更ゼロ時のコミット抑止（`git diff --cached --quiet` で事前判定）、tag 衝突時の非致命化。ririca-main は使い捨てブランチなので push は force になる。
**気になっていること**: 統合後の ririca-main のフロントエンドビルドが通るか（pnpm install 込みで時間がかかる）。misskey4ririca の develop が7月のまま古いが、統合スクリプトは upstream/develop を直接使うので実害なし — fork の develop を同期するかは別途判断。

##### 2026-12-01 15:40 — 項目2・3 完了（シェルがシミュレータで misskey.io にブート）
**やったこと**: 統合スクリプト実働化（スキップ対応）→ ririca-main 再生成・force push（`2026.11.1-ririca.0`）。シェル実装: build-shell.mjs（www/ 組み立て + manifest 解決）、ランチャ3ファイル、Capacitor sync。iOS は3つの罠を越えた: (1) CLI が `--packagemanager SPM` を小文字化して比較する既知バグ → 一時 pod シムで add を通過、(2) Xcode 27 は deployment target 15 未満とUIScene 未対応を拒否 → 18.2 に引き上げ + SceneDelegate/マニフェスト追加、(3) cap sync が tools 5.9 × `.iOS(.v18)` の矛盾した Package.swift を毎回再生成 → fix-capapp-spm.mjs を sync に連結。シミュレータで launcher → misskey.io visitor 接続まで実証（スクリーンショット保存・送付済み）。UI 修正2件（type=url 検証回避、visitor は sessionStorage）。シェル一式コミット済み（`b0e2b32b37`）。
**今の見立て**: Phase 0 の残課題「Capacitor WebView の Secure Context」は、visitor ブートが通った時点で基本線はクリア（crypto.subtle 等の個別 API は U3 のログイン実装時に露見する）。完了条件のうち残るは「ログイン→TL」の human-judgment のみ。
**次の自分へ**: レビューエージェント2体の指摘対応 → knowhow 記録（Capacitor の3つの罠 + standalone ブート手順の更新）→ Progress アーカイブ → [addf] コミット。オーナーからトークンが来たらシミュレータでログイン検証（ランチャに貼るだけ）。iPhone Duo は閉じると外側画面にアプリが出ない点に注意（開いて検証する）。
**気になっていること**: deployment target 18.2 は frontend のビルドターゲット（safari18.2）に合わせた判断で、サポート下限を切り詰めている。ストア提出時に再考の余地。Android は gradle ビルド未実施。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）

##### 2026-12-01 16:00 — Plan 0002 完了（ログイン→TL まで実証、品質ゲート済み）
**やったこと**: レビュー指摘を全件修正（詳細はチェックリスト）。オーナー指示で mistems-main の orb-dev-server スキルを使い、既に running だった dev1 環境（`http://dev1.localhost:3080`）へ固定トークン `orbdevadmintoken` でログイン → ホーム TL → WS ストリーミングをシミュレータで実証。ATS の localhost サブドメイン例外が必要だった（knowhow 記録済み）。knowhow 2件記録、Plan 0002 完了、TODO を Phase 2 へ更新。
**今の見立て**: Phase 1 の完了条件は3つとも満たした（human-judgment の項目はスクリーンショットをオーナーに送付済み、異議があれば差し戻し）。未回答の Questions は Q2（アプリ ID・署名）と Q3（デフォルトブランチ切替）で、どちらも Phase 2 を塞がない。
**次の自分へ**: 次タスクは Phase 2 の Plan 起票から（U3 token-signin / U4 multi-account の設計。1.7 方式「未ログイン時はランチャだけ」が実証済みなので MkSignin 置換は不要の見込みが強まった）。オーナーリクエストの「diff-spec U2〜U6 の現 develop 照合」も候補。Android の gradle ビルドは未実施のまま。
**気になっていること**: dev1 環境は他セッション（MISTEMS）の持ち物なので止めない・seed し直さない。misskey4ririca の develop ブランチが7月のまま古い（統合は upstream/develop 直参照なので実害はないが、いつか同期するか判断が要る）。
