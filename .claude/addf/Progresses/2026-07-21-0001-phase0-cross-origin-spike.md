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

### 現在のタスク: Plan 0001 — Phase 0 クロスオリジン接続の検証スパイク

#### サブタスクチェックリスト

- [x] 1. 検証環境の準備
  - [x] 1.1 misskey worktree（`ririca/instance-origin-decouple`、origin/develop=b51d5ba0a0 ベース）を作成
  - [x] 1.2 ローカル Misskey サーバー（db+redis は docker :55432/:56379、backend はネイティブ :53000）を起動し、テストアカウント ririca + トークンを作成
- [x] 2. 2行パッチ + メタ注入
  - [x] 2.1 `packages/frontend-shared/js/config.ts` の apiUrl/wsOrigin を address 由来に変更（2行のみ）
  - [x] 2.2 フルビルド後、`instance_url` メタ注入 HTML + /vite 静的配信サーバー（scratchpad/standalone-server/server.mjs、:55173）で配信
- [x] 3. 実地検証
  - [x] 3.1 クロスオリジン API: CORS は `access-control-allow-origin: *`、preflight で authorization 許可。認証は body `i` / `Authorization: Bearer` 両対応を確認
  - [x] 3.2 公開インスタンス裏取り: misskey.io / misskey.dev とも `*`（Origin: capacitor://localhost でも許可）
  - [x] 3.3 WebSocket: `ws://localhost:53000/streaming?i=<token>` へ接続、フレーム受信・リアルタイム反映（リロードなし）を確認
  - [x] 3.4 トークンログイン（localStorage['account'] 注入 + リロード）→ ホーム TL にノート4件表示をスクリーンショットで確認（Playwright。claude-in-chrome が応答しなかったため切替）
  - [x] 3.5 漏れは `/sw.js` 登録の1件のみ（実地の全リクエスト監視 + 静的 grep の両面）。auth/miauth の location 依存は U3 スコープとして記録
  - [x] 3.6 未ログイン状態の表示確認（検証 STEP1）: アカウント注入前に別オリジン配信ページを開き、visitor UI が表示されることをスクリーンショット（01-visitor.png）で確認 — U1 の「未ログイン時の起動ガード」が develop では不要になっている裏付け
- [x] 4. 結果反映
  - [x] 4.1 Go 判定と漏れ一覧を docs/ririca-diff-spec.md に反映（U1 に実証済み注記も追加）
  - [x] 4.2 Plan 0001 に検証記録を追記、human-judgment 項目（upstream PR 化）は Questions.md に Q1 として投下
- [x] 5. 品質ゲート完了
  - [x] Stage 1: ドキュメント整合確認（README Phase 表・TODO のフェーズ進行・リンク整合を更新）
  - [x] Stage 2: addf-code-review-agent + addf-doc-review-agent 並列 → Critical/High なし、Medium 1件・Low/Warning 数件を全て修正（断定表現の範囲修正・一次記録の裏付け追記・Q1 の選択肢改善）
  - [x] addf-contribution-agent → ADDF 本体への候補2件を検出、主題外のため Plan 0004 に切り出し TODO 登録

#### 日記

##### 2026-07-21 — タスク開始
**やったこと**: ブートシーケンス完了（Feedback/Questions/Dashboard 未対応なし）。Plan 0001 を選択し、README・ririca-diff-spec.md（U1・Phase 0 検証リスト）を読了。fork 用クローンは `~/workspace/misskey-worktrees/misskey`（origin=misskey-dev/misskey、misskey4ririca remote は未設定）と特定。
**今の見立て**: トークンログイン検証にはローカル Misskey サーバー（docker）が最も自律的。ポート違い=別オリジンで CORS 検証が成立する。確信度8割で進行中。
**次の自分へ**: worktree 作成 → config.ts パッチ → frontend ビルド → docker サーバー → ブラウザ検証の順。検証は読み取り専用、恒久変更は missRirica-client の docs/Plan のみ。
**気になっていること**: misskey4ririca リポジトリ（GitHub 側）が実在するか未確認だが、Plan 0001 は「試作ブランチは worktree 内・push 不要」なので今回は影響なし。Capacitor WebView origin（検証事項5）は今回のスパイクでは完全再現不可 — ブラウザ + localhost 別ポートで代替し、その旨を結果に明記する。

##### 2026-07-21 14:45 — 検証完了・Go 判定
**やったこと**: 検証一式完了。CORS/認証/WS/TL 表示すべて OK、判定 **Go**。パッチはコミット `4ed41b6420`（fork worktree の `ririca/instance-origin-decouple`）。diff-spec と Plan 0001 に結果反映、upstream PR 化の判断は Questions.md Q1 に投下。検証は Playwright で実施（claude-in-chrome 拡張が2回タイムアウトしたため切替 — ユーザー環境設定の Playwright 優先とも整合）。
**今の見立て**: Plan 0002（Phase 1）のブロッカーは解消。残るは品質ゲートと完了処理のみ。
**次の自分へ**: 品質ゲート Stage 1（ドキュメント整合）→ Stage 2（code+doc レビュー並列）→ knowhow 記録 → TODO 更新 → Progress アーカイブ → コミット。検証環境（backend :53000、静的サーバー :55173、docker 2コンテナ）は後始末済みのはず — 未了なら `docker compose -f <scratchpad>/misskey-server/compose.yml down` とバックグラウンドプロセス停止を。
**気になっていること**: 検証用の一時ファイル（配信サーバー・Playwright スクリプト）は scratchpad にあり、セッション終了で消える。Phase 1 の統合スクリプトで index.html 生成ロジック（manifest.json → CLIENT_ENTRY/CSS 解決）を再実装する際は Plan 0001 の検証記録が頼り — 記録の粒度はそれを意識して書いた。

##### 2026-07-21 15:10 — 品質ゲート完了・タスククローズ
**やったこと**: レビュー3体（code/doc/contribution）完了。Critical/High なし。指摘（断定表現の範囲超過・一次記録の裏付け欠如ほか）を全て修正。knowhow `misskey-standalone-frontend.md` 起票・INDEX 登録、Feedback.md にプロセス改善2件、主題外発見は Plan 0004 に切り出し。検証環境（backend/静的サーバー/docker）は撤収済み。
**今の見立て**: Plan 0001 は完了。オーナー待ちは Questions.md Q1（upstream PR 化）のみ。
**次の自分へ**: 次タスクは Plan 0002（Phase 1 土台）が最優先。fork worktree `ririca-instance-origin-decouple` とビルド済み `built/` はそのまま残してある — Phase 1 の統合スクリプト検証に再利用できる。
**気になっていること**: fork の GitHub リポジトリ（misskey4ririca）が未作成の可能性。Phase 1 で push が必要になった時点で要確認。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）
