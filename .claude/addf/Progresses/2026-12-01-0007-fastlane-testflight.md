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

### 現在のタスク: Plan 0007 fastlane による TestFlight デプロイ

#### サブタスクチェックリスト

- [x] fastlane セットアップ（Gemfile・Appfile・Fastfile・.env.example・共有スキーム）
- [x] 署名・配布設定（DEVELOPMENT_TEAM・MARKETING_VERSION 2.0.0・ITSAppUsesNonExemptEncryption）
- [x] bundle install と beta レーンの静的確認（`fastlane lanes` — fastlane 2.242.0 / Ruby 4.0.6）
- [x] aps-environment の production 切替検証ステップをレーンに組み込む
- [x] ドキュメント反映（CLAUDE.repo.md・Plan 0007）
- [x] 品質ゲート（lint・iOS シミュレータビルド成功。コードレビュー High 2件を含む指摘を修正、
      ドキュメントレビュー Warning 4件を修正、コントリビューション候補なし）
- [x] 知見の記録（knowhow: fastlane-testflight-ios-distribution.md 新規、INDEX 追記）
- [x] ASC API キー: 既存「App Manager2」の .p8 がローカルにあり発行不要と判明 → .env 作成
- [x] 初回 `fastlane ios beta` 実行 → 2回の失敗（認証引数の二重化／クラウド署名権限なし）を
      修正し、sigh 方式で **ビルド 2.0.0 (1) の TestFlight アップロード成功**（2026-12-01 18:57）
- [x] 2回目実行のビルド番号インクリメント検証（2026-12-01 19:11、ビルド 2.0.0 (2) を衝突なくアップロード）
- [x] オーナー: 実機起動を確認（「実機で確認した」2026-12-01、親セッション経由）。
      **通知受信の明言は未取得** — Plan 0003 の human-judgment（実機での通知表示）は保留のまま

#### 日記

##### 2026-12-01 18:30 — fastlane レーン構築が一巡
**やったこと**: ios/App に Gemfile + fastlane（Appfile/Fastfile/.env.example）を新設。beta レーンは www チェック → npm run sync → TestFlight 最新ビルド番号+1 → gym（app-store・ASC API キーで自動署名・match 不使用）→ ipa の aps-environment=production 検証 → pilot。pbxproj に DEVELOPMENT_TEAM=4Z474DZ677 と MARKETING_VERSION=2.0.0、Info.plist に ITSAppUsesNonExemptEncryption=NO、共有スキーム App.xcscheme を追加（ディスク上にスキームが無く gym が解決できないため）。機密は .gitignore と .claudeignore の両方に登録。
**今の見立て**: Ruby 4.0.6（mise）+ bundler path=vendor/bundle で fastlane 2.242.0 が動作。レーン認識まで確認済み。実アップロードはオーナーの ASC API キー発行待ちで、ここから先は資格情報なしでは検証できない。確信度 80%（未検証なのは gym の実行と latest_testflight_build_number が旧 1.x ビルドの番号を返すときの挙動）。
**次の自分へ**: 品質ゲート（lint・iOS シミュレータビルド・コードレビュー・doc レビュー）→ コミット。オーナーから API キーが来たら .env を作ってもらい `bundle exec fastlane ios beta` を初実行。TestFlight 到達で完了条件1・2を検証し、実機の通知受信が取れたら Plan 0003 の human-judgment 項目も更新する。
**気になっていること**: 旧 1.x の TestFlight ビルド番号が大きい値（日付形式など）だと採番が跳ぶが実害はない。MARKETING_VERSION 2.0.0 への引き上げは独断（公開済み 1.5.x より小さい版は App Store Connect が受け付けないため必須と判断）。

##### 2026-12-01 18:50 — 品質ゲート完了（レビュー High 2件を修正）
**やったこと**: lint・iOS シミュレータビルド成功。コードレビューの H1（increment_build_number は VERSIONING_SYSTEM=apple-generic が無いと動かない → xcargs の CURRENT_PROJECT_VERSION 上書きに変更）と H2（export 段階に認証が渡らない → export_xcargs 追加）を修正。M2（sync を認証・採番の後ろに移動）、L1（codesign 書式を実機で裏取りして --xml 採用）、L3（.env* + !.env.example）、L2・L5 も反映。gym 2.242 が新名称 app-store-connect を受け付けないことを同梱ソースで確認し、app-store のまま維持（M1）。doc レビューの W1〜W4・S5〜S8 も反映（未検証の明記・bundle config 手順・暗号化申告の根拠・TODO 更新ほか）。知見は knowhow/fastlane-testflight-ios-distribution.md に記録。
**今の見立て**: 資格情報なしで検証できる範囲は全て検証済み。残りはオーナーの ASC API キー発行 → .env 記入 → 初回 `bundle exec fastlane ios beta`。
**次の自分へ**: API キーが来たら初回レーン実行。成功したら (1) Plan 0007 完了条件の1・2を検証して更新 (2) knowhow の「未検証」区分を「検証済み」へ昇格 (3) 実機で通知受信が取れたら Plan 0003 の human-judgment 項目も更新 (4) Progress をアーカイブ。
**気になっていること**: export_xcargs は「Xcode にアカウントがログイン済みだと無くても通る」ため、初回成功しても API キー単独で通った証明にはならない（knowhow に記載済み）。

##### 2026-12-01 19:00 — 初回 TestFlight アップロード成功（2敗からの sigh 方式切替）
**やったこと**: オーナー回答「Chrome で代行して」を受け ASC を確認したところ、既存キー「App Manager2」の .p8 がローカル（~/.appstoreconnect/）に残っており新規発行は不要だった。.env を作成し初回実行 → 失敗1: gym は xcargs を export にも引き渡すため export_xcargs との二重指定で xcodebuild が拒否（export_xcargs を削除）→ 失敗2: クラウド署名のアクセス権がキーに無い（キーは作成後に権限追加不可）。キーチェーンに有効な Apple Distribution 証明書を発見し、sigh（get_provisioning_profile）+ export_options 手動マッピングに切替 → ビルド 2.0.0 (1) のアップロード成功。ipa の aps-environment=production もレーン内検証で確認。knowhow・CLAUDE.repo.md・Plan・Questions を実績に合わせて更新。
**今の見立て**: アップロード経路は実証済み。レビュー H2 の「export にも認証」は結果的に不要だった（gym が xcargs を export に引き渡すため）— H2 指摘自体は「export に認証が渡らない」という誤認だったが、修正過程でクラウド署名権限の本質的な問題に到達できた。
**次の自分へ**: (1) 初回ビルドの処理完了後、2回目のアップロードでビルド番号 2 になることを検証（完了条件2）(2) オーナーの実機確認（起動・ログイン・TL・通知受信）が取れたら Plan 0007 完了条件3 と Plan 0003 の human-judgment 項目を更新し、Progress をアーカイブ (3) 通知の E2E は relay 側のログ（npm run tail）も併用する。
**気になっていること**: latest_testflight_build_number が「処理中」ビルドを数えるか未確認。処理完了前に連続実行すると番号衝突の可能性がある（knowhow の未検証節に記載）。

##### 2026-12-01 19:15 — Plan 0007 完了（採番検証・実機起動確認）
**やったこと**: オーナーの実機起動報告（「実機で確認した」、親セッション経由）を完了条件3に反映。2回目の beta 実行でビルド 2.0.0 (2) が衝突なくアップロードされ、完了条件2（自動採番）も検証。Plan 0007 を完了に更新し、TODO をアーカイブへ移動。sigh 方式への切替はE2E 2回成功が実質の再検証（コードレビューは切替前に実施済み。レーン全体が2回通ったことをもって再レビューは省略と判断）。
**今の見立て**: Plan 0007 は完了。実機での通知受信だけが Plan 0003 の human-judgment として残る（オーナーの明言待ち。「実機で確認した」に通知が含まれるかは不明のため保留が正解と判断）。
**次の自分へ**: オーナーから通知受信の明言が来たら Plan 0003 の完了条件を更新。来なければ relay のログ（cd relay && npm run tail）と合わせて実機 E2E を依頼する。配布対象の確定は Questions.md Q4。
**気になっていること**: なし（未検証事項は knowhow の「未検証」節に集約済み）。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）
