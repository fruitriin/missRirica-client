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

### 現在のタスク: Plan 0005（必須要項リスト）+ Plan 0006（アセット・Android）

モード: normal × relaxed × balanced。A-2（コントリビューション元リンクの画面特定）と
アイコン元画像はオーナー回答待ちのため、A-2 は保留・アイコンは「1.x 流用」の仮判断で進める。
knowhow フィルタは省略（同セッション内で Plan 0002 時に全読み済み・以後の追加は自分の記録2件のみ）。

#### サブタスクチェックリスト

- [ ] 項目A: fork `ririca/store-compliance`（寄付・登録導線の standalone 時非表示。A-2 は保留）
- [x] 項目B-fork: `ririca/token-signin`（signin 入口を `__ririca.openLauncher()` へ委譲）→ `33e2d2f43c`（レビュー済み・push 待ち）
  - 対象3入口のうち MkVisitorDashboard.signin() と please-login.ts のみ。accounts.ts の
    MkSigninDialog は同一サーバーのアカウント追加用なので触らない（要項6 の自然充足を崩さない）
- [x] 項目B-シェル: `__ririca.openLauncher` ブリッジ + forceLauncher フラグ（sessionStorage）実装・lint 通過
- [x] 項目C: シェルのアカウント台帳（`ririca:accounts` + activeAccountId、サーバー別グルーピングの
  スイッチャー、切替=メタ+account 書き換え+リロード、インスタンスキャッシュの混線確認）
- [ ] 統合: 統合スクリプトに store-compliance を追加 → ririca-main 再生成 → build:frontend →
  sync → シミュレータ E2E（要項1〜6 のテスト方針どおり）
- [x] 0006 項目1: アイコン・スプラッシュ・表示名（1.x の 1024px アイコンを origin/main から抽出し @capacitor/assets で生成。背景 #1f2d23。シミュレータでの見た目確認は E2E 時）
- [ ] 0006 項目2: Android ビルド実働確認 → **ブロック**: この Mac に Android SDK / Java が無い（~/Library/Android/sdk 不在、java 不在、AVD ゼロ）。導入はオーナー判断待ち
- [ ] 品質ゲート（lint/ビルド/コードレビュー/ドキュメントレビュー）・knowhow・Plan/TODO 反映
- [ ] Progress アーカイブ・コミット

#### 日記

##### 2026-12-01 18:10 — Plan 0005+0006 着手（並列実装の割り振り）
**やったこと**: 対象コードの特定。寄付 popup は `boot/main-boot.ts` 277-283、登録導線は
`MkVisitorDashboard.vue`（joinThisServer/exploreOtherServers）と `ui/visitor.vue` ヘッダ、
signin 入口は MkVisitorDashboard.signin() と `utility/please-login.ts`。A-2 候補 c の
github-corner（visitor.vue 冒頭）は保留のため不触。standalone 判定は `url !== window.location.origin`
（U2 の SW ガードと同一条件、config.ts への変更なし＝ブランチ間コンフリクトなし）。
**今の見立て**: fork 2ブランチは独立 worktree でサブエージェント並列。シェル側（ブリッジ・台帳）は
メインで実装。misskey リポジトリには AGENTS.md の規約（SPDX・locale・skills 参照義務）があるので
エージェントのプロンプトに明記する。
**次の自分へ**: 統合スクリプトのブランチ一覧に store-compliance が無いので追加を忘れない。
切替時のインスタンスキャッシュ混線（miLocalStorage 'instance' 等）は E2E で必ず見る。
**気になっていること**: capacitor://localhost では全インスタンスが同一オリジン＝localStorage を
共有する。本家の設定系ストア（pizzax）がインスタンス間で混ざる可能性は v1.5 でも問題だった領域
（U4 のレジストリ同期無効化）。今回の E2E で実態を掴む。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）

##### 2026-12-01 18:40 — シェル側と 0006 アセット完了、fork は token-signin 済み
**やったこと**: シェル全面改修（台帳 ririca:accounts / activeAccountId、サーバー別スイッチャー、__ririca.openLauncher → sessionStorage フラグ + リロード、接続先変更時に instance/instanceCachedAt キャッシュ破棄、Phase 1 キーからの移行）。アイコン・スプラッシュを 1.x 資産から生成。統合スクリプトに store-compliance 追加。token-signin はサブエージェント実装をレビュー済み（ririca-bridge.ts をハブにする良設計、+33行）。
**今の見立て**: 残りは store-compliance のレビュー → 両ブランチ push → 統合 → build:frontend → sync → シミュレータ E2E。E2E の確認項目: 要項1（寄付ダイアログ非表示）・要項3（visitor の登録導線非表示）・要項4（visitor のログイン→ランチャ）・要項5（2サーバー切替）・混線（dev1 ⇄ misskey.io 切替で instance キャッシュ）。
**次の自分へ**: token-signin のベースは f4700c46aa（ローカル origin/develop が前進していた）だが統合は upstream/develop に reset するので気にしない。E2E で同一サーバー2アカウント目のトークンが要る: dev1 の seed ユーザー user01 のトークンは「管理者 API で発行できるか」要確認（だめなら admin のみで要項5 は2サーバー構成で検証）。
**気になっていること**: Android SDK 不在で 0006 項目2 がブロック。オーナーに導入可否を聞く（Homebrew: temurin + android-commandlinetools か Android Studio）。
