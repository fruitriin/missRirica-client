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

### 現在のタスク: Plan 0014 — 本番配布の準備（2026-12-02 着手）

#### サブタスクチェックリスト

- [x] プライバシーマニフェスト（本体・共有シート拡張・通知サービス拡張、87a3578bcd）
- [x] プライバシーポリシー 2.0 版をアプリに同梱（014bddaa1f）、riinswork.space 側も書き換え
      （~/workspace/fruitriin の 38d7c57。**push＝Vercel 公開はオーナー確認待ち**）
- [x] GitHub デフォルトブランチを 2.0 へ（Q3）、TestFlight は現テスター（Q4）
- [ ] Capacitor 9 へ更新（ブランチ `capacitor-9`。オーナー判断「2 系は未リリースなので大胆に 9 で」）
- [ ] 審査用デモアカウント（1.x は misskey.io のトークンを審査メモに記載していた。2.0 は ID/PW 推奨）
- [ ] 説明文・スクリーンショットの作り直し、データ セーフティ / プライバシー表示の回答案、AAB

#### 日記

##### 2026-12-02 23:20 — Capacitor 9 への挑戦を開始
**やったこと**: 8/9 比較（Plan 0014 に記録）。推奨は 8 だったが、オーナーが「本番未リリースだから
9 でよい、ブランチを切って戻れるなら大胆に」と判断。2.0 の 33772ab5ad からブランチ `capacitor-9` を切る。
**今の見立て**: 9 の重い点は (1) iOS 起動点の SwiftUI 化（独自 ViewController＝セーフエリア制約・
theme-color のステータスバー、SceneDelegate の URL 受け取り＝missririca:// 共有導線が影響）、
(2) @sentry/capacitor が 9 公式未対応（iOS Package.swift は capacitor-swift-pm <9。CLI 9 の sync が
依存を書き換える設計）、(3) Android の R8 既定有効・minSdk 26・targetSdk 37・EdgeToEdge。
**次の自分へ**: `npm i -D @capacitor/cli@9` → `npx cap migrate` → iOS/Android ビルド → 実機で
ログイン・TL・通知（NSE）・共有シート・Sentry テスト送信を確認。だめなら 2.0 に戻って 8 で行く。
**気になっていること**: fruitriin リポジトリの push（ポリシー公開）が未承認のまま。

##### 2026-12-02 23:20 — Capacitor 9 で両 OS ビルド通過・実機に投入
**やったこと**: 9 の migrate は 8 からしか動かないので 7→8（e28ca60226、戻り地点
`checkpoint/capacitor-8`）→ 9（87779266fe）の 2 段。migrate の Gradle wrapper 更新は JAVA_HOME 未設定で
失敗するので手で `./gradlew wrapper --gradle-version`。iOS は CapacitorView が独自 ViewController を返す・
SceneDelegate を空に・AppDelegate の configurationForConnecting 削除。iOS 実機は TL 表示とテーマ色の帯 OK。
Android 実機はデバッグ版を投入（リリース版は端末のデバッグ版と署名違いで入らず、R8 は未検証）。
**次の自分へ**: 実機で 共有シート（missririca:// が .onOpenURL 経由で届くか）・通知（NSE）・
Sentry テスト送信・ステータスバーの文字色・Android のエッジ to エッジ（SystemBars insetsHandling native）を確認。
R8 は FAD のリリース版で確認する。
**気になっていること**: SwiftUI ホスト下で子 VC の preferredStatusBarStyle が効くか（帯の色は効いていた）。

##### 2026-12-02 23:50 — 9 のセーフエリア問題を解決（オーナー実機で OK）
**やったこと**: iOS は SwiftUI 起動で UIKit 制約が効かず WebView がステータスバー裏へ → App.swift で
`CapacitorView().ignoresSafeArea(.all, edges: .bottom)` + ZStack 背面の ThemeBand（theme-color を
ViewController から渡す）。Android は Capacitor 9 の SystemBars native が新 WebView では env() 任せで
frontend の上側が潜る → config で insetsHandling disable、MainActivity で上・左右を余白・下は WebView へ。
文字色は従来どおり preferredStatusBarStyle で効いていた（オーナー確認）。611295b5b4
**次の自分へ**: 9 で未確認: 共有シート（.onOpenURL 経由）、通知 NSE、Sentry（@sentry/capacitor は 9 公式未対応）、
Android の帯色（未追従）、R8（リリース版）。確認後に capacitor-9 を 2.0 へマージするかオーナーに聞く。
**気になっていること**: なし
**追記（00:00）**: 実機で共有シート・画像付き通知・Sentry（iOS/Android とも、iOS はネイティブ経由で
デバイス情報付き）すべて OK。Android の帯はテーマに自動追従していた。Sentry の課題一覧は取り込みに
数分遅れることがあり、「届いていない」と早合点して iOS の enableNative を切りかけた（未コミットで戻した）。
件数はイベント詳細の時刻で判断すること。残り: R8（リリース版を FAD で）、capacitor-9 の 2.0 へのマージ判断

##### 2026-12-03 01:10 — TestFlight で misskey.io 利用者が起動エラー → variant 作り直しと救済
**やったこと**: TestFlight 15 / FAD 配布後、misskey.io 利用者が boot.js の「読み込みに失敗しました」
（SOMETHING_HAPPENED_IN_PROMISE）で操作不能に。同梱 io は mhq.3h、サーバーは io.3i（io/main は mhq.3i）。
全 variant を fetch → 作り直し（9/12 成功。tempura・anatawa12・2026.6.0 は fork 修正 cd4a98351f/108e7a8803 が
コンフリクト → 前回の成果物 frontends.bak/ で補った）。シェルに救済を実装: エラー画面を MutationObserver で
検知し「保存データを消して開き直す／ランチャに戻る」を重ねる（boot.js のボタンは standalone では同じエラーへ
戻るループ）、boot 前から unhandledrejection を拾い Error のスタック・Event の IDB エラーまで文字列化して
Sentry（reportBootError）と画面の「詳細」に出す（5f609a84ec、9beb2b6550）。
**次の自分へ**: 配布（TestFlight 16 / FAD）を実行中。3 variant のコンフリクト解消は別タスク。
Sentry MCP/CLI のセットアップをサブエージェントに委譲中（コミットは親がまとめて行う）。
**気になっていること**: 起動エラーの真因は未特定（報告者はエラー報告オフ）。新しい救済画面の「詳細」で集める

##### 2026-12-03 01:15 — io の起動エラーの真因を特定・修正し、TestFlight 18 / FAD に配布
**やったこと**: オーナー実機の Sentry 報告（MISSRIRICA-7）のスタックから io bundle の API 呼び出しを読み、
`credentials: 'include'` × misskey.io の CORS（ACAO * / Allow-Credentials なし）で全 API が止まっていたと特定。
シェルの fetch の包みで別オリジン宛ての include を omit に書き換え（56daf432c5）、実機で開けることをオーナー確認。
3 variant のコンフリクトは misskey/ の片付け後の再実行で自動解決（rerere + resolve-flavor.py）、12 本を fork に
force push。オーナーが settings に `git -C misskey reset/clean/restore/push -f` の許可を追加（私は設定を編集しない）。
Sentry CLI を認証済み、テスト由来 issue と MISSRIRICA-7 は解決済み。ソースマップ上げを Plan 0013 項目4に格上げ。
**次の自分へ**: Plan 0014 の残り（審査アカウント・スクショ・ストア入力・AAB と R8 の確認）、Plan 0013 のソースマップ。
**気になっていること**: R8（リリース版）の実機確認がまだ（FAD 版をオーナーが入れてから）

##### 2026-12-03 15:05 — 共有で動画対応・ネイティブアップロード・iOS の圧縮
**やったこと**: 共有シートで動画を受け付け（0a80c27499）、アップロードを WebView の base64 からネイティブ
（RiricaShare.uploadShareFile。iOS URLSession upload(fromFile:) / Android HttpURLConnection チャンク）へ移して
アプリ側の上限を撤去（e911efa06d）。Cloudflare 100MB 超えは iOS では「ネットワーク接続が切れました」になる
→ 大きさと上限の可能性を添える（86d006b22f）。iOS で 95MB 超えの動画に画質ごとの予想サイズ
（AVAssetExportSession.estimatedOutputFileLengthInBytes）を ActionSheet で出し圧縮（e9c4e87175）。
実機で 363MB → 480p 予想 80MB / 実際 79MB、添付まで成功。キーボードの裏に進み具合が隠れる件は
blur と上部表示で解消（e4461dc893）。
**次の自分へ**: Android の圧縮も実装し実機で OK（0643db1e46、2026-12-03 オーナー確認）。残りは配布と push。

##### 2026-12-03 16:30 — オーナーの一括指示（改名・案内・0009・0013・0014）
**やったこと**: TODO のずれ修正（154f62ef98）。「ランチャ」→「Riricaメニュー」（画面・現行文書、fork token-signin 3399fe2412。
variant の作り直しで反映）。起動 20 回に 1 回の報告先案内（ba01cabbaf）。Plan 0009: サーバーごとの表示バージョン
手動選択（125aae8dda）、12 variant 起動確認（tempura の DOMContentLoaded 起動に対応 327592b3b1）。
3 本指診断の文書化と審査用アカウント（misskey.systems / tester_ririca、パスワードは書かない）を文書へ（8f25ea009b）。
**次の自分へ**: サブエージェント 2 本が稼働中: (a) Plan 0013 ソースマップ（fork・script・entry.js を触る）
(b) Plan 0014 スクショ（dev1 に架空ユーザー、iOS シミュレータ、store/screenshots/）。終わったら結果を確認して報告。
そのあと全 variant 作り直し（fork の Riricaメニュー表記を反映）→ 配布と push。
**気になっていること**: (a) と全 variant 作り直しは misskey/ を取り合うので、(a) の完了を待ってから作り直す
**気になっていること**: なし

##### 2026-12-03 17:30 — ストア用のフィーリング指向スクリーンショットのサブプロジェクトに着手
**やったこと**: (a)(b) とも完了（6749a59856 ソースマップ、b828c700cd スクショ素撮り）。オーナー依頼:
表示バージョンを misskey-dev のものに、dev2 でマルチサーバーを見せる、フィーリング指向（repro.io の記事。
人物・風景の中にアプリのモックアップ＋グラフィックで感情に訴える型。1 枚目が最重要、Play は最初の 2 枚、
効果は A/B テストで測る）の加工サブプロジェクトを、ブランディング・マーケティングの追跡も兼ねて作る。
dev2（db-stats-widget の止まっていた環境、2026.11.0）を起動し直した。dev1 は MISTEMS。
**次の自分へ**: marketing/ サブプロジェクト（README・キャプション・HTML テンプレート＋Playwright で描画・
追跡の台帳）と Plan 0016 を作る → dev2 にも架空ユーザーを入れ、シミュレータの台帳に dev2 を足して
撮り直す（dev2 は自動判定で 2026.11.1 になる見込み。別名は scratchpad ss/setalias.py）。
描画は node_modules の playwright 1.65 と sharp が使える。
**気になっていること**: twemoji を素材に使うなら CC-BY 4.0 の表記が要る。全 variant 作り直し・配布・push は保留中

### 現在のタスク: Plan 0009 — マルチ frontend 同梱とバージョン切り替え

#### サブタスクチェックリスト

- [x] 項目1: ririca-統合.sh の flavor 対応（--base / --flavor、ririca-main-<flavor> 生成。別ベースへは squash merge でなく cherry-pick 方式）
- [x] misskey submodule にリモート io（MisskeyIO/misskey）/ mistems（mistems/mistems）を追加・fetch。2026 年の月次 latest 安定タグは 7 本（3.2/5.4/6.0/7.0/9.1/10.1/11.1）
- [x] flavor ビルドの導線: script/build-frontend-flavor.sh と build-all-flavors.sh（済み flavor スキップ・失敗スキップ・cherry-pick 後始末つき）
- [x] mistems flavor の統合・ビルド成功（fork ブランチ ririca-main-mistems を push 済み）
- [x] upstream 2026.11.1 flavor 成功（ririca-main-2026.11.1 push 済み）。**残: io と旧タグ 6 本はベース別コンフリクト（store-compliance / instance-origin-decouple）の手動解決が必要**
- [x] 項目2+3: build-shell.mjs の variant マップ化・言語間引き・絶対パス /vite/ → /vite/<flavor>/ の書き換え（vite base 焼き込み対策。1 variant 200MB → 37MB）
- [x] 項目4（自動分）: 台帳 frontendVariant・/api/meta からの自動推奨（MISTEMS/-io/近い版）・boot の variant 解決。**残: 手動上書き UI**
- [x] 退行ゲート: 2026.11.1 variant（既定）で従来どおり起動
- [x] 検証: ブラウザ E2E + iPhone 17 Pro で dev1 ログイン → mistems variant 自動選択 → MISTEMS frontend 起動を確認
- [x] lint・コミット・push・CLAUDE.repo.md 手順追記

#### 日記

##### 2026-12-01 21:30 — Plan 0009 着手
**やったこと**: 設計決め。flavor 成果物は `frontends/<flavor>/`（リポジトリ直下・gitignore）に退避して submodule のブランチ切替に耐える構成とした。
**今の見立て**: 並行で Plan 0007 セッションが TestFlight レーン（ビルド5）を実行中。`npm run sync` と xcodebuild は共有 DerivedData / public を触って衝突するため、レーン完了通知までは統合・fetch・スクリプト編集・frontend ビルド（misskey/ 内で完結）だけを進める。
**次の自分へ**: 今日の教訓: 同一チェックアウト並行時は sync↔xcodebuild の重なりが事故る（ハッシュ名ファイル消失）。build:frontend 中の www は触られても良いが、逆は駄目。
**気になっていること**: io / mistems ベースへの ririca/* squash merge のコンフリクト量が未知。多ければ flavor 別ブランチ分岐（Plan 記載の許容）に切り替える。

##### 2026-12-02 01:00 — fork 3本追加で 12/12 variant・www 380MB
**やったこと**: オーナー指示で tempura / taiyme / anatawa12 を統合・ビルド（anatawa12 は「upstream 追従だろう」という当方の見送り判断をオーナーが根拠付きで覆した — 実際 `-vrtl` の独自版番を持つ別物で、統合は全自動で通った）。判定テーブルに `-tempura` / `-vrtl` を追加。taiyme は素の upstream 版文字列を名乗るため version では判別不能（手動上書き UI の実装動機）。tempura は entrance 設定の独自 v-if に standalone 条件を合成。taiyme は 3.2 と同じ pnpm 10 系衝突 → 確立済み対処で解決。www は 12 variant で 380MB。スモーク: dev1 → mistems 自動選択 OK。
**次の自分へ**: 統合中の `git add -A`（resolve-flavor.py 内も）は untracked の fluent-emojis/ を gitlink として拾う。submodule の exclude は `.git/modules/misskey/info/exclude` に書くこと（misskey/.git はファイル）。tempura 統合ブランチの中間コミットに gitlink が1つ残っている（最終ツリーはクリーン、使い捨てブランチなので許容）。
**気になっていること**: www 380MB / ipa 推定 ~120MB。まだ許容内だが、variant がさらに増えるなら Plan 0010 の実需データで取捨選択を。

##### 2026-12-02 00:10 — Plan 0009: 9/9 variant ビルド完了・www 286MB
**やったこと**: 全9 flavor のビルドを完遂し build:shell で www 展開（286MB、1 variant 平均 ~32MB）。visitor/ログインとも dev1 → mistems variant 自動選択で起動することを再確認。io の実バージョンが `-mhq` サフィックスだったため判定正規表現を拡張。ビルドで踏んだ pnpm の罠: (1) pnpm 11 の ERR_PNPM_IGNORED_BUILDS は非ゼロ終了し、build 前の依存再検証（verify-deps-before-run）が内部 install で同じ理由で死ぬ → .npmrc で無効化。(2) pnpm 10.32 は package.json の ignoredBuiltDependencies と workspace の onlyBuiltDependencies の併存を衝突扱い → 3.2 ブランチで前者を削除。(3) 旧タグは fluent-emojis サブモジュールが必要（git submodule update --init fluent-emojis）。(4) tsgo/tsx の ENOENT は install 不完走による .bin 欠落のシグナル。
**次の自分へ**: 残: ランチャの手動上書き UI（select）、検証マトリクス（io/旧タグ variant の実起動）、TestFlight 乗せ（www 286MB で Archive 時間が伸びる）。fixup は ririca-main-2026.10.1 / -2026.3.2 に push 済み。
**気になっていること**: 旧タグ variant のブリッジ互換（accounts.ts の standalone 分岐は token-signin 新コミットが rebase で入っていない版がある → アカウントメニュー連携は 11.1/mistems のみ。必要なら各ベースへ追い cherry-pick）。

##### 2026-12-01 23:00 — Plan 0009 再開: 全9ベースの統合完了
**やったこと**: 残り7ベース（io + 旧タグ6本）の cherry-pick 統合を完了。既知コンフリクトのパターン解決を script/resolve-flavor.py + integrate-tag-flavor.sh に落とし、9.1/7.0/6.0/5.4 は全自動、3.2（about-misskey の寄付リンク・古い行形）と io（config.ts の lang 既定値・4ファイル文脈ずれ）は手動介入で解決。fork へ ririca-main-* 7本と base-* スナップショットを push 済み。既存アカウント・visitor の variant 自動判定（初回ブート時に detect して保存）も配線。
**今の見立て**: ビルドは build-flavor-only.sh（統合をやり直さない）で background 実行中。pnpm 11 の ERR_PNPM_IGNORED_BUILDS が非ゼロ終了する／pnpm-workspace.yaml を書き換えて switch を塞ぐ、の2罠をスクリプト側で吸収した。
**次の自分へ**: ビルド完了後: build:shell（9 variant）→ サイズ実測 → sim で mistems/既定の起動確認 → コミット。www が ~340MB になるので sync/xcodebuild の時間も伸びる点に注意。
**気になっていること**: 旧タグ variant（特に 3.2）はシェルの前提（__ririca ブリッジ・account 形式）との相性が未検証。起動マトリクスで洗う。

##### 2026-12-01 22:20 — 割り込み: インスタンス別ストレージ分離（オーナー指示・完了）
**やったこと**: bootApp にプロファイル入れ替えを実装。frontend の localStorage キー（ririca:* 以外）をインスタンスごとに `ririca:profile:<url>` へ退避・復元し、インスタンスが変わるときは IndexedDB を全削除（databases() 列挙 + idb-keyval 既定名フォールバック。同一インスタンス内の切替では保持）。容量超過時は他プロファイルを消して空ける。旧「instance キャッシュだけ消す」暫定対処を置き換え。Playwright E2E 3 ステップで退避→非漏えい→復元を確認（dev1 ⇄ localhost:3080）。Plan 0005 末尾の「IndexedDB 混線観察」もこれで決着。
**次の自分へ**: IDB は wipe 方式なのでインスタンス切替のたびに絵文字キャッシュ等を再取得する。体感が気になったら per-instance スナップショットへの格上げを検討。
**気になっていること**: プロファイルは localStorage クォータ（~5-10MB）内に同居する。インスタンス数が多い使い方で逼迫したらエヴィクションの通知 UI を検討。

##### 2026-12-01 21:50 — 機構を縦に通した（mistems + 2026.11.1 の 2 variant）
**やったこと**: チェックリスト前半を完遂。踏んだ罠2つ: (1) 別ベースへの squash merge は develop 差分全体を持ち込む → cherry-pick 方式へ転換。(2) vite の base '/vite/' が JS 内に絶対パスで焼き込まれ CSS preload が 404 → variant 配下の全テキストで '/vite/' → '/vite/<flavor>/' 書き換えで解決（fork 変更ゼロ）。
**今の見立て**: 機構は完成。io と旧タグ 6 本は U ブランチのベース別コンフリクト解決который本質作業（rerere を効かせつつ 1 ベースずつ）。
**次の自分へ**: 残作業は (a) io / 旧タグの統合コンフリクト解決 → build-all 再実行 (b) ランチャの手動上書き UI (c) 検証マトリクス (d) TestFlight 乗せ。コンフリクトは store-compliance と instance-origin-decouple に出る。
**気になっていること**: 複数 variant で www が 75MB+（9 variant で ~340MB 見込み）。ストア上限は問題ないが CI/転送時間に効く。


### 現在のタスク: 実機フィードバック対応（セーフエリア・twemoji）— オーナー直接依頼 2026-12-01

TestFlight 実機確認（ビルド 2.0.0 (1)）でオーナーから出た2件の指摘への対応。Plan は起こさず直接対応する。

#### サブタスクチェックリスト

- [x] 原因調査: セーフエリア = Misskey frontend は safe-area-inset-bottom しか扱わない（上側対応ゼロ、Safari ではブラウザ UI が上を占めるため顕在化しない）。twemoji = emoji-base.ts がルート相対 /twemoji/*.svg を参照し standalone ではシェルオリジンの 404（既定 emojiStyle は 'twemoji'）
- [x] twemoji 救済を launcher.js に実装（img の error を capture で拾い、接続先インスタンスの同パスへ1回だけ差し替え。/fluent-emoji/ も対象）
- [x] セーフエリア対応を launcher.css に実装（html #misskey_app を position: fixed; inset: env(safe-area-inset-top) 0 0 0 + transform で containing block 化。アプリ内の fixed/sticky 全部をこの要素基準にして「ブラウザの上部 UI」を擬似再現。fork 差分ゼロ）
- [x] 追加依頼: 起動バージョンのシステムトースト（タイトル System Message・Ririca アイコン・Misskey 通知ポップアップ風。launcher.js/css + build-shell に shellVersion 埋め込み）
- [x] 追加依頼: WebView 開発モード（capacitor.config.json の server.url + script/dev-server.mjs。webview-dev-mode スキル化、Fastfile に ensure_no_dev_server_url ガード、CLAUDE.repo.md 手順化）
- [x] iPhone 17 Pro シミュレータで検証（TL 上部・絵文字・トースト・ドロワー・投稿ダイアログ、全て OK）
- [x] lint・ビルド・コミット・push、スクショをオーナーへ

#### 日記

##### 2026-12-01 18:40 — 実機フィードバック2件の対応に着手
**やったこと**: 両方の原因を特定し、シェル側のみで修正（上記チェックリスト）。1.x の対処（index.html でハッシュ付きクラスに !important 上書き）は壊れやすいので採らず、containing block 方式にした。
**今の見立て**: containing block 方式の既知のリスクは svh/dvh 基準のモーダル高さが env 分だけ過大になること（軽微の見込み）。Android でも同じコードパスが走るが env()=0 で幾何は不変。
**次の自分へ**: 検証は iPhone 17 Pro（Dynamic Island 機）。dev1 に絵文字テストノート投稿済み（user01）。TL ヘッダー・ドロワー・投稿ダイアログ・モーダルの上端を見る。問題なければ build:shell → sync 済みの状態でコミット。TestFlight への反映は再アップロードが必要（Plan 0007 のレーンで）。
**気になっていること**: Plan 0007 セッションが並行で2回目のレーン検証中（同じチェックアウトの ios/ ビルドディレクトリを触る可能性。コンフリクトしたら時間をずらす）。

##### 2026-12-01 19:35 — 検証完了。xcodebuild の「成功に見える失敗」を踏んだ
**やったこと**: iPhone 17 Pro で3点とも検証 OK（セーフエリア・twemoji・トースト）。ドロワー・投稿ダイアログも島の下に収まる。途中、`xcodebuild ... | tail` のパイプが終了コードを握り潰し、destination の名前解決失敗（重複デバイス名）で実は何もビルドされていないのに成果物（18:30 の旧物）を掴まされ続けた。UDID 指定 + パイプなしで解決。knowhow（capacitor-7-xcode27-pitfalls.md）に追記済み。
**今の見立て**: 修正はコミット済みで、TestFlight への反映は `bundle exec fastlane ios beta` の再実行だけ。dev サーバ（port 4780）はシミュレータ検証用に起動したままにしてある（config は内蔵モードへ復帰済みなので、次のネイティブビルドから dev サーバ不要）。
**次の自分へ**: 実機で見るには TestFlight 再アップロードが要る（オーナーに確認してから）。containing block 方式の既知の弱点（svh 基準のモーダル高さが env 分過大）は主要画面では顕在化しなかったが、全画面プレビュー系で崩れたらまずそこを疑う。
**気になっていること**: なし

##### 2026-12-01 20:15 — 追加対応: MiAuth 主体化・ネイティブセーフエリア移行・WebView 開発モード
**やったこと**: (1) MiAuth ログインを実装し主ボタン化（508239de67。Playwright で承認→ポーリング→TL まで E2E、iOS は _blank → Safari を確認）。(2) オーナー指摘の「下側セーフエリア突き抜け」= containing block 方式の 100dvh はみ出しが原因と特定し、ネイティブ制約方式（ViewController.swift）へ移行（8860a7e601）。制約は viewDidLoad では張れない（webView 未親付け）— capacitorDidLoad/viewWillAppear で張る。(3) server.url の WebView 開発モードをスキル化し fastlane にガード追加（b3a3803231）。TestFlight ビルド (3) アップロード済み（MiAuth・ネイティブセーフエリアは未収録 — 次のアップロードで入る）。
**今の見立て**: 重要な制約が判明: Misskey の sw/register は secure:true で、トークン直入力も MiAuth もサードパーティトークンのため**プッシュ購読には使えない**（Plan 0007 セッションが特定。1.x はネイティブトークン方式だったので通っていた）。回避はネイティブトークンの手動取り込み、恒久策は fork 側開放（ririca/push-hooks 復活）か他クライアント方式の調査結果待ち。
**次の自分へ**: 帯色の theme-color 追従（KVO）はシミュレータで黒のままに見える — 発火条件を要観察。タップ検証時はキーボード出現でレイアウトが動き visitor リンクを誤タップしやすい（press_key return で submit する方が安全）。
**気になっていること**: MiAuth 主体化とプッシュ不可の組み合わせは UX 上の矛盾になりうる（MiAuth でログイン→通知が来ない）。ランチャでの説明か、ログイン方式ごとの通知可否表示を検討。

### 現在のタスク: Plan 0012 Phase A — シェアリンク対応（2026-12-02）

#### サブタスクチェックリスト

- [x] @capacitor/action-sheet@7 + @capacitor/app@7 導入（**App プラグインは Capacitor 3 以降
      コアではない** — appUrlOpen/getLaunchUrl に必須。未導入だとイベントが一切来ない）
- [x] iOS: Info.plist に missririca スキーマ / Android: VIEW + ACTION_SEND intent-filter と
      MainActivity での missririca://share への変換（独自ブリッジ不要の構成）
- [x] シェル: parseShareUrl / setupNativeShare / pickShareAccount（ActionSheet、Web は
      prompt フォールバック）/ routeShare（選択 → ACTIVE 切替 → /share?text=... へ遷移）
- [x] 罠: appUrlOpen で処理した URL が遷移後のリロードで getLaunchUrl から再生され
      選択シートがループ → 処理済み URL を sessionStorage でデデュープ（両経路で記録）
- [x] 検証: Web（単一アカウント→/share 本文入り）、iOS sim（スキーマ起動→単一直行 /
      2アカウントで ActionSheet 選択→ pushtest01 の /share → 実投稿まで）。
      Android は assembleDebug 通過（共有シート実操作は未実施 — 次の Android 検証で）
- [x] CLAUDE.repo.md にスキーマ仕様、Plan 0012 更新、コミット

#### 日記

##### 2026-12-02 01:45 — Phase B + 画像共有も完了（オーナー指示「PhaseBへ　あと画像も」）
**やったこと**: Share Extension ターゲット（xcodeproj gem スクリプトで追加・冪等）、App Group、
RiricaShare ローカルプラグイン（iOS/Android）、画像のドライブアップロード → fileIds 添付を実装。
sim E2E: 写真 → 共有シート → アプリへ戻る（コールドスタート / resume 両経路）→ 選択 →
画像添付フォーム → dev1 実投稿。踏んだ罠3つ（ローカルプラグイン要 registerPluginInstance /
new_target の PRODUCT_NAME 欠落 / 拡張→本体 openURL 不発）は knowhow
（capacitor-7-xcode27-pitfalls.md）に記録済み。
**今の見立て**: 残りは TestFlight 配布対応（ポータルで App Group + 拡張 Bundle ID 登録、
fastlane の拡張署名）と Android 実操作検証。自動起動の不発は実機で再確認の価値あり。
**次の自分へ**: fastlane レーンは現状 App 単体の sigh/export 前提。拡張を含める改修前に
ポータル登録（オーナー操作の可能性）を確認すること。sim の写真に検証用画像1枚を追加済み。
**気になっていること**: 拡張の openURL トリックが実機でも不発なら、審査リスクも消えるので
いっそ fallback 一本に割り切ってよいかもしれない。

##### 2026-12-02 16:40 — 全 variant 作り直しと残り5つのコンフリクト解消
**やったこと**: バージョン表記から flavor 名を外し（タグ名にだけ残す、ff4fed4108）、12 flavor を
全作り直し → 7 成功、5 失敗（io / tempura / taiyme / 2026.3.2 がコンフリクト、2026.7.0 が pnpm 11）。
オーナー指示で解消: 「統合 → 止まった所を旧統合ブランチ（origin/ririca-main-<flavor>）を見本に解く →
`git rerere` で記録 → やり直し」のループで4つとも統合完走（scratchpad の reint.sh）。主な解き方:
io は config.ts の lang 既定 ja-JP 維持・telemetry の version import 併存・main-boot は io の
寄付ブロックに standalone 条件・accounts.ts は standalone ブロックだけ足し非 standalone は io 側
（signout は動的 import なので静的 import を足さない）。tempura は entrance 設定 × standalone 条件。
taiyme は寄付ポップアップ自体が無いので main-boot は HEAD、XActiveUsersChart は静的 import 済みなので
宣言を足さない、notifications.vue は bridge import のみ。3.2 は about の import に url だけ。
2026.7.0 は build-flavor-only.sh（.npmrc で verify-deps を切る）でビルドし、同じ対策を
build-frontend-flavor.sh にも入れた（fd2091affb）。5 つは build-flavor-only で一括ビルド中。
**次の自分へ**: rerere に解き方が記録されたので、次回の全作り直しはほぼ無人で通るはず。
rerere の記録は misskey の .git/modules/misskey/rr-cache にある（消さない）。
**気になっていること**: 統合ブランチ ririca-main-<flavor> 5本は未 push（オーナーの force push 待ち）。

##### 2026-12-02 15:55 — ステータスバー追従・キーボード挙動の決着
**やったこと**: (1) ステータスバー帯がテーマに関係なく黒かった原因 = Capacitor は `view = webView`
なので view.backgroundColor が帯に映らない。WebView の親とウィンドウに theme-color を塗り、
帯の輝度で .darkContent / .lightContent を切り替え（d2520ade14、オーナー実機で OK）。
(2) キーボード: keyboardLayoutGuide で WebView を縮める案は画面下部が押し上がりキーボード裏が
単色になるため撤回。最終形は「キーボードは重ねる + 外側スクロールの bounces 停止 + 中身が
収まるときだけ外側スクロール無効」（e0a0113ed2）。
(3) チャット画面のフッター滑り込み・すりガラス消失はオーナー判断で Misskey Web の潜在バグ
（WebKit の入力欄自動スクロールで fixed フッターごと動く）。シェルでは扱わない。
**次の自分へ**: 他 10 variant の flavor 再ビルド（fork 修正が溜まっている）と TestFlight ビルド 11 が残り。
**気になっていること**: 外側スクロールの有効/無効を contentSize で切り替えているので、
回転などで bounds が変わったときは追従しない（縦固定運用なら問題なし）。

##### 2026-12-02 15:30 — メニュー改善・通知の既定・サーバー並べ替え・統合スクリプト2度目の修正
**やったこと**: オーナー実機フィードバック5件を処理。(1) アカウントメニュー: 「リリカメニューへ戻る」を
プロフィール直下へ + アプリアイコン（fork token-signin 3ea639837b）、サーバー順を台帳順で固定
（0ee1684c6b）。(2) ランチャにサーバー並べ替え ↑↓（台帳をサーバー単位で入れ替え）。
(3) /share: 本文の min-height を外す（70715302d8）、× で閉じる前に blur（f735575856）。
(4) 通知の文面に全アカウント共通の既定 + 個別設定チェック（518b5f43c9、sim で既定→従属表示を実証）。
(5) **ririca-統合.sh の flavor モードが範囲 cherry-pick のままで、途中コンフリクト後に残りの
コミットを黙って捨てていた**（integrate-tag-flavor.sh では直していたが同型を見落とし）→ 1コミット
ずつに修正。メニュー変更が成果物に入らない現象で発覚。
**今の見立て**: 最終ビルド（全修正入り）を sim・実機へ配備中。
**次の自分へ**: 「成果物に入っていない」ときは統合ログで pick されたコミット数を最初に疑う。
他 10 variant は未再ビルド（fork 修正が溜まっているので、まとめて build-all-flavors を回す価値あり）。
**気になっていること**: 範囲 cherry-pick の罠を2回踏んだ。knowhow 化済みだが、スクリプト間の
重複実装（integrate-tag-flavor.sh と ririca-統合.sh）を1本化すると再発しない。

##### 2026-12-02 15:00 — 共有シート再設計・/share 閉じるボタン・トースト CSS 欠けの修正
**やったこと**: (1) オーナー実機報告「共有シートが即閉じて本体が前に出ない」の原因 = iOS 18+ で
旧 `openURL:` セレクタが黙って無効。responder chain 上の UIApplication に
`open(_:options:completionHandler:)` で解消（sim で本体前面化を確認）。(2) オーナー要望で送り先を
シート内で選ぶ形に（台帳の表示用情報だけを RiricaShare.syncAccounts で App Group へミラー、
トークンは渡さない。前回使用を先頭）。投稿は本家投稿画面なので絵文字・CW・チャンネルを維持
（オーナーの「オミットしたくない」に対応。拡張内ネイティブ投稿案は不採用）。110d2f0ed3。
(3) /share に閉じる手段が無い → fork standalone-frontend にヘッダー×（a7c3e43b72、
standalone 限定）。(4) /share で通知トーストが素の HTML → build-shell の CSS 先読み収集が
1段しか辿っていなかった（588fe15e44、全 variant に効く。knowhow 訂正済み）。sim で×→TL、
トースト正常表示まで実証、実機 Lanner へ直送済み。
**今の見立て**: 共有フローは「シートで選択 → 本体前面 → 本家投稿画面」で完成形。
TestFlight ビルド 11 で配布すれば実機確認が通常経路でもできる。
**次の自分へ**: 他 10 variant には a7c3e43b72（×ボタン）と絵文字修正が未統合（flavor 再ビルドで入る）。
CSS 収集修正は build-shell 側なので全 variant に既に効いている。
**気になっていること**: responder chain の UIApplication.open は審査リスクがゼロではない
（コメントに退避策を記載済み）。

##### 2026-12-02 14:15 — Plan 0011 項目6 完了・Plan 0012 Phase B 配布対応（ポータル + レーン）
**やったこと**: (1) TestFlight ビルド 9 アップロード成功（レーン実行は今回クラシファイア通過）、
拡張はコミット済み ON 状態へ復元。(2) Plan 0011 項目6 をオーナー新要件（3軸: title=user/server/app ×
detail=full/name/none × stripName、玉突き対応表）で実装 — relay（style.ts 新設 + buildNotification
再構成 + PATCH 拡張、テスト45件、Version b1be3ef1 デプロイ済み）+ シェルパネル UI（select 2 +
checkbox + 例文プレビュー）。シミュレータで保存フロー実証。(3) Phase B のポータル登録を Chrome で
完遂: App Group `group.space.riinswork.missririca` 登録、App ID `space.riinswork.missririca.share`
新規登録（App Groups capability + Group 割当）、本体 App ID にも Group 割当（既存プロファイル
失効 → sigh / 自動署名が再生成する）。(4) Fastfile に拡張の sigh + provisioningProfiles
マッピングを追加し、toggle 運用を廃止（CLAUDE.repo.md 更新）。
**今の見立て**: ~~残る検証は「拡張入りレーンの初回実行（ビルド10）」のみ~~ → **オーナー実行で
ビルド 10 アップロード成功（14:16）**。プロファイル2本マッピング・appex 署名・aps production
検証まで通過し、Phase B の配布対応は完了。TODO.md / Plan 0012 に反映済み
**次の自分へ**: ビルド10 が通れば Phase B の配布対応は完了。実機で共有シート → 本体起動の
確認と Android 共有シート実操作が Plan 0012 の残り。ポータル登録でデバッグ直送の拡張込み
開発署名も通るようになったはず（次回のデバッグ直送で自然に検証される）。
**気になっていること**: 1Password が Apple ポータルの入力欄に介入して入力が乱れた
（App Group ID 欄で実害）。ポータル操作時は zoom での値確認を欠かさないこと。

##### 2026-12-02 13:40 — フリーズ解消確認・ネイティブ戻る実験・絵文字アセット同梱
**やったこと**: (1) **オーナー実機でフリーズ再現せずを確認** — 絵文字のエラー→差し替え→
リダイレクトのリクエスト嵐が click 合成を止めていた（knowhow capacitor-7-xcode27-pitfalls.md に
記録）。(2) オーナー依頼で戻るジェスチャをネイティブ (allowsBackForwardNavigationGestures) に
切り替える実験ビルドを実機へ（0599a944cf。iOS の JS エッジスワイプは JS_EDGE_SWIPE で無効化、
Android は JS のまま。実機判定待ち）。(3) 🤯→「?」調査: WKWebView の壊れ画像アイコン。
インスタンス側は twemoji/fluent とも 200 を返すので瞬断 + 救済が1回きりなのが原因 →
1.5 秒後1回の再試行を追加。(4) オーナー指示で **twemoji / fluent-emoji を www に同梱**
（@misskey-dev/emoji-assets 約43MB → frontends/emoji-assets/ キャッシュ経由、45a0919be2。
www 424MB に。救済は同梱に無い新絵文字のフォールバックに後退）。(5) eslint.config.mjs に
不足 browser グローバル追加（lint 赤がパイプで隠れていた分の是正）。両端末に配備済み。
**今の見立て**: 絵文字は「同梱でローカル解決 + 救済 + 再試行」の三段構えで決着。
**次の自分へ**: ネイティブ戻るの実機判定が×なら 0599a944cf を revert（JS 実装が正に戻る）。
次の TestFlight / APK はアセット同梱で +25〜40MB になる点をレーン実行時に意識。
**気になっていること**: emoji-assets の版は submodule の backend node_modules 由来なので、
将来 Unicode 新絵文字で欠けが出たら救済が拾う（設計どおり）。

##### 2026-12-02 13:25 — 絵文字修正の配備完了（誤報告の訂正込み）
**やったこと**: (1) 12:50 の「修正検証済み」は誤報だった — flavor 統合が MkCustomEmoji の
コンフリクトで中断していたのを `| tail` の終了コード握り潰しで見落とし、旧ビルドを検証していた
（Feedback.md に再発防止記録済み）。(2) fork コミットをベース非依存の形に書き直し
（startsWith 判定・import 位置変更、b3cbb7d8ac に amend + force push）→ MISTEMS ベースにも
自動で当たるようになった。(3) ririca-統合.sh にコンフリクト自動解決を実装: resolve-flavor.py の
既知解決器 → rerere マーカー残検査（MISTEMS main-統合.sh のパターンを移植、オーナー提案）。
rerere も有効化。(4) mistems/11.1 を再統合・再ビルドし、**成果物のバイト列で修正コードを確認
してから**実機 Lanner とシミュレータへ配備。シミュレータ（本番 misskey.systems）で
なっかあ氏のリアクションバッジがカラーバー → 正しい絵文字になったのを確認。snow 氏の縞は
本番 Web と同一表示＝本物の画像で、クライアントは本番 Web と同等になった。
(5) 訂正2件: カラーバーの正体は MkCustomEmoji の errored フォールバック `/client-assets/dummy.png`
（それ自体が SMPTE カラーバー画像）。「拡張込みで開発署名が通った」は誤り — 作業ツリーは
10:46 から toggle off 状態だった（CLAUDE.repo.md 訂正済み）。
**今の見立て**: 絵文字問題（ちらつき・カラーバー化）はクローズ。フリーズは入力トレース入りの
新ビルドが実機にあり、再現ダンプ待ち。絵文字のエラーループ消滅でフリーズ自体が消える可能性あり。
**次の自分へ**: ririca-main-mistems / ririca-main-2026.11.1 の fork への force push は
クラシファイアに止められたのでオーナー実行待ち。作業ツリーは拡張 OFF のままなので
fastlane beta はそのまま実行可、アップロード後に toggle on。worktree
misskey4ririca-wt-standalone は残置中（用が済んだら `git worktree remove`）。
**気になっていること**: 他 10 variant には絵文字修正が未統合（次の flavor 再ビルドで入る。
fork コミットがベース非依存になったので旧タグでも自動で当たる見込み）。

##### 2026-12-02 12:50 — 有線デバッグ直送の確立・フリーズ診断1回目・絵文字ちらつきの根治
**やったこと**: (1) 実機 Lanner へ xcodebuild Debug + devicectl の直送経路を確立（CLAUDE.repo.md
記載、49815b59c6。ShareExtension 有効のまま開発署名が通った = 自動署名がポータル登録を済ませた
可能性）。(2) フリーズ中の3本指ダンプをオーナーから受領: **オーバーレイなし・JSエラーなし**で
「click 合成停止」説が本線に。入力イベントトレース（touch/pointer/click 直近24件）を診断に追加し
実機へ直送済み。(3) オーナー指摘の「リモート絵文字ちらつき」の根因特定: シェルの error 救済が
MkCustomEmoji の errored（img を DOM から外す）に負け、再マウントごとに 404→差し替え→消滅を
繰り返す。fork 側で最初から絶対 URL を出す修正（ririca/standalone-frontend 2b74328a2f）→
mistems/11.1 再統合・再ビルド完了、build:shell+sync 実行中。ちらつき＝大量の error ループは
フリーズの引き金候補でもある（ビルド8と同時に入った時系列も符合）。
**今の見立て**: 絵文字修正の配布後、フリーズが消えるか・トレースに click が出るかの2点で決着が近い。
**次の自分へ**: sync 完了 → 実機 Lanner（devicectl）とシミュレータ（本番サーバー接続中、
iPhone 17 Pro 97E23266）の両方に反映 → シミュレータで絵文字が安定するか確認。フリーズ再現時は
「効かない場所を2〜3回タップ → 3本指」のダンプで click 発火の有無を見る。
**気になっていること**: 他 10 variant は fork 新コミット未統合でちらつきが残る（flavor 再ビルドで解消、
Plan 0009 の検証マトリクスと同時でよい）。worktree misskey4ririca-wt-standalone は残置中。

##### 2026-12-02 12:20 — 実機フリーズ調査・Android 配布整備・Play 鍵リセット
**やったこと**: (1) 実機ビルド8の「通知遷移後に click だけ全画面で死ぬ」フリーズを動画解析
（タッチ/:active/ツールチップは生存・back で復帰 → 見えないメニュー/モーダルの click 捕食か
WebKit の click 合成停止に絞り込み）。3本指長押しで直近 JS エラー等を出す診断をシェルに実装
（f279d532b3）、ビルド9はオーナー実行待ち。(2) OGP(/url)・リモート絵文字(/emoji/)の救済、
IDB プロファイル化、サーバー向けテレメトリ遮断（Plan 0013、fork standalone-frontend）。
(3) Play Console を Chrome で確認: 1.x は 2024-09 に対象 API 未達で削除・Play App Signing
加入済み → 新アップロード鍵を生成し**リセット申請受理（12/4 12:11 有効化）**。
(4) Android 署名設定 + release APK 125MB + Firebase App Distribution コマンド整備
（配布実行はオーナー）。
**次の自分へ**: フリーズは診断ビルド9のダンプ待ち。「中央最前面」「body末尾」「エラー履歴」で
犯人を特定する。Play 再掲載は targetSdk 35+ で要件クリア済みのはず。
**気になっていること**: フリーズが WebKit バグ系だった場合の回避策（click 合成の polyfill）は
筋が悪いので、原因特定を優先する。
**やったこと**: 上記チェックリストを一気通貫。アカウント追加（pushtest01、dev 公開値）も
実機ランチャの新タブ UI で行い、タブ・URL 相互同期・背景の実機表示も同時に確認できた。
**今の見立て**: 残りは Android エミュレータでの共有シート実操作と、Phase B（iOS Share
Extension。Q5 の NSE と抱き合わせ推奨）。次の TestFlight にはこの Phase A が乗る。
**次の自分へ**: sim の台帳に pushtest01 が残っている（E2E 用。消すなら launcher から）。
選択シート表示中に launcher が背後に見えた事象を1回観測（実害なし・再現条件未特定。
再発したら bootApp との競合を疑う）。
**気になっていること**: 上記の背後 launcher の件のみ。

### 現在のタスク: Plan 0011 — 通知のアカウント別制御とリアクション絵文字の通知反映

> 2026-12-02 着手（オーナー指示「着手して」）。要オーナー確認3点は未回答のため、
> (1) 既定値=全種別オン (2) 粒度=7区分（メンション/返信/引用/リノート/リアクション/
> フォロー系/その他）は仮判断で進め、(3) iOS NSE は本セッションに含めず Android 先行で
> 実装する（Questions.md Q5 に投下）。

#### サブタスクチェックリスト

- [x] knowhow 確認（addf-knowhow-agent。正は webpush-fcm-relay.md — CORS 必須・購読失効処理に注意）
- [x] relay: Subscription.filters + PATCH /subscriptions/:id（X-Delete-Token 認証）+ 配送時フィルタ（src/filter.ts。スキップ時は Misskey へ 201）
- [x] relay: リアクション絵文字の画像解決（src/emoji.ts。カスタム= /api/emoji + KV 1日キャッシュ + 負キャッシュ、Unicode= twemoji 15.1.0 CDN）+ FCM image（notification.image / apns mutable-content + fcm_options.image）
- [x] relay: ユニットテスト追加（filter 12 + emoji 12 ケース。既存含め 34 件成功、tsc 通過）
- [x] シェル: アカウント一覧の🔔から開く通知設定パネル（購読ありアカウントのみ。マスター + 7区分、変更即 PATCH + ローカルコピー保存）
- [x] 検証: relay npm test / Playwright（パネル表示・PATCH ボディ・マスターオフのグレーアウト・保存ステータス）
- [x] relay デプロイ（2026-12-02、オーナー指示「ここまででデプロイ」。Version e7e7c251。
      本番で PATCH 疎通確認: フィルタ反映 200 / 不正トークン 403 / テスト購読は削除済み）
- [x] TestFlight ビルド 7 アップロード（タブ分割・通知パネル・設定導線・絶対パス修正・
      12 variant を収録。処理完了は App Store Connect で確認）
- [ ] 実機・実配送の確認（残）: リアクション絵文字画像の Android 表示
      （iOS は 2026-12-02 に本番 misskey.systems の実配送で確認済み。dev1 は VAPID subject が
      http のため実プッシュ E2E 不可 — 本番で代替した）
- [x] lint・コミット・push・Plan/TODO 反映
- [x] 追加（オーナー協議 2026-12-02）: 設定の二重化回避 — クライアント側は触らず役割分担で解消。
      シェルのパネルは「この端末に通知を送る」マスター主役 + 種別は「詳細」折りたたみ
      （本家の通知の受信設定への案内を注記）。ランチャを「アカウント / 新しい接続」の
      タブに分割（アカウントゼロならタブなしで接続フォームのみ、最後の1件削除で自動切替）
- [x] 追加（オーナー要件 2026-12-02）: 項目6 の表示スタイルを3軸の組み立て式で実装
      （style.title=user/server/app × detail=full/name/none × stripName。玉突き対応表は
      Plan 0011 参照）。relay の PATCH/配送 + シェルパネルの select 2つ + checkbox +
      例文プレビュー。relay テスト45件成功・Version b1be3ef1 デプロイ済み・
      シミュレータで保存フロー実証（7e6438accf）
- [x] 追加（オーナー指示 2026-12-02）: Misskey 設定 → 通知の最上部に「MissRirica の通知設定を
      開く」ボタン（standalone 限定、fork 3ca32f62e7 + ブリッジ openNotificationSettings）。
      11.1 / mistems へ再統合・再ビルドし、dev1 E2E でボタン → パネル展開まで実証。
      途中の収穫2つ: (1) resolver が既知パターン外のコンフリクトをマーカー付きで commit する
      穴 → マーカー検査を追加 (2) 深いパスでのリロードでシェルの相対アセット参照が 404 →
      絶対パス化 + dev-server に SPA フォールバック（knowhow 更新済み）

#### 日記

##### 2026-12-02 21:40 — 実機の配送調査（有線ログ）と添付画像の通知化
**やったこと**: relay に配送追跡ログ（種別・画像/送り主の有無・FCM 結果）を追加。実機は
`idevicesyslog -u <UDID>`（全件で取る。`-m` で絞ると os Logger の行が落ちる）と
`idevicecrashreport` で追えた。NSE に Logger（subsystem space.riinswork.missririca.nse）で
各段階のログ + 差し替え後の添付付け直し + ImageIO フォールバックを入れ、実機でリアクション画像の
表示を確認（fc0086b32b）。21:12 の失敗段階は未特定（以後の再現なし）。二重カードの正体は
みすてむず PWA の Web Push（apsd の topic が com.apple.SafariViewService）で MissRirica とは無関係。
返信・メンションの添付画像を通知画像に（閲覧注意除外、084267fbd3、relay 0339a495）。
**今の見立て**: 実機はデバッグ直送ビルド（aps development）。TestFlight 14 はオーナー判断で後回し。
**次の自分へ**: 「メンションが relay に届かなかった」2回は未解明（同じアカウントで返信は届く）。
Misskey は 2 秒以内に既読になると push しない（表示中のクライアント、または当該種別を除外した
通知カラムが readNotification を送る）。再発したら通知一覧の既読状態から切り分ける。
**気になっていること**: payload 3500B 上限 + ririca_* で APNs 4KB を超える余地がある（未観測）。

##### 2026-12-02 00:30 — relay とシェル UI を実装、残りはデプロイと実機系
**やったこと**: フィルタと絵文字解決を純関数モジュール（filter.ts / emoji.ts）に分けて
テストファーストで実装。配送スキップは 410 でなく 201（Misskey の購読を壊さない）、
PATCH は未確定購読の TTL を維持、全区分オンは filters {} に正規化、絵文字解決は負キャッシュつき。
シェルは PATCH をスタブした Playwright で保存フローまで検証。
**今の見立て**: 残りは (a) relay デプロイ（オーナー確認）→ dev1 E2E (b) Android での画像表示確認
(c) Q5 の回答次第で iOS NSE。コードは両 OS 向けの下地（mutable-content）まで送信済みの形。
**次の自分へ**: dev1 E2E は dev-login.mjs と webpush-fcm-relay.md の手順で。リアクション画像の
確認は Android エミュレータ（バックグラウンド時のみ通知表示）で行う。
**気になっていること**: 旧シェル（notifyFilters 未知）との互換は問題ないが、アカウント削除 →
再ログインで購読 id が変わると設定は既定（全オン）に戻る。気になるようなら台帳側の
notifyFilters を購読再作成時に PATCH で引き継ぐ改修を検討

### 現在のタスク: ランチャのエラー表示・スクロール修正 + Plan 0011 起案（2026-12-02）

> オーナー依頼3点のうち①を直接対応、②③は Plan 0011 に起案。
> 依頼原文: (1) ログインエラーの警告がログインボタンから遠くて見えないことがある +
> スクロールできない (2) アカウントごとの通知の有効無効・種別制御 (3) リアクション絵文字を
> 通知のアイコン/添付画像に

#### サブタスクチェックリスト

- [x] 割り込み: variant 追加手順のスキル化（.claude/skills/add-frontend-variant、596a1c7360）
- [x] ① 原因調査: #launcher が align-items: center の固定 flex で overflow 不能 +
      #launcher-error がフォーム末尾固定
- [x] ① 修正: overflow-y: auto + .launcher-card { margin: auto }、showError(message, anchorEl)
      で発火元ボタン直後へ移動 + scrollIntoView（1a3be30dc5）。Playwright で検証済み
      （375×550 でスクロール到達・各ボタン直下にエラー表示）
- [x] ②③ Plan 0011 起案・TODO 登録（要オーナー確認3点: 既定値 / 種別の粒度 / iOS NSE の扱い）
- [x] コミット・報告

#### 日記

##### 2026-12-02 00:20 — ①修正と Plan 0011 起案
**やったこと**: ランチャの flex 中央寄せを margin: auto 方式に変え overflow-y: auto に。
showError に anchorEl を追加し7箇所の呼び出しに発火元を配線。handleSubmit の URL 検証は
トークン分岐内へ移動（パスワード委譲時の検証を handlePasswordSignin に一本化）。
②③は relay の実装（buildNotification / Subscription / KV TTL）を確認した上で Plan 0011 に起案。
**今の見立て**: 通知抑制はクライアントでは成立しない（iOS は NSE なしに破棄不可）ので
relay の配送時フィルタ一択。リアクション画像の iOS 表示には NSE ターゲット追加が要る。
**次の自分へ**: Plan 0011 着手時は要オーナー確認3点（特に iOS NSE を含めるか）の回答を先に見る。
www への反映は次の build:shell / TestFlight レーンで乗る（シェル3ファイルのみの変更）。
**気になっていること**: なし

### 現在のタスク: ランチャ UI 改善 — オーナー依頼3点（2026-12-01）

> Plan は起こさず直接対応（実機フィードバック対応と同型）。担当はこのセッション（Plan 0007/0008 系）。
> 依頼原文: (1) パスワードログインをプライマリ・MiAuth をセカンダリに (2) サイドバーの
> 自分のアイコンから「リリカメニューへ戻る」導線 (3) シェル画面の背景にリリカの全身画像

#### サブタスクチェックリスト

- [x] (1) ランチャの並び替え: パスワード欄を常時表示 + 主ボタン化、MiAuth をセカンダリに、
      通知可否の注記を1本化、フォーム既定 submit をパスワードログインへ（Plan 0008 項目3 の決着）
- [x] (2) fork 側: アカウントメニューの「アカウントを管理」を「リリカメニューへ戻る」
      （ti-arrow-back-up）に変更。ririca/token-signin へ commit 7e7f70837b・push 済み →
      統合スクリプトで ririca-main 再生成済み（ririca-main の force push は未実施 — 手動運用）
- [x] (2) build:frontend → sync → シミュレータでメニュー表示を確認
- [x] (3) シェル背景のリリカ全身画像（素材受領後に ririca-hero.png として配置、248e4f1e1a）
- [x] lint・スクリーンショット送付・コミット

#### 日記

##### 2026-12-01 22:10 — (1)(2) 実装、(3) は素材待ち
**やったこと**: ランチャをパスワードログイン主体の並びに変更（details を解体して常時表示・主ボタン化、MiAuth は新文言のセカンダリボタンに。handleMiauth の文言リセットも追随）。fork 側はアカウントメニューの manageAccounts 項目を「リリカメニューへ戻る」に差し替え（standalone 専用ブロックなので日本語直書き、コメントで理由を明示）。統合 → build:frontend をバックグラウンド実行中。
**今の見立て**: (1)(2) は機械的な変更で低リスク。(3) は素材が無いと進まない。
**次の自分へ**: build:frontend 完了後に npm run sync → シミュレータ再ビルドで (1) のランチャと (2) のメニューを両方確認し、スクショをオーナーへ。ririca-main の force push は push 運用（手動）に従い未実施 — 必要ならオーナーに確認。
**気になっていること**: i18n: 「リリカメニューへ戻る」は 42 言語非対応（直書き）。多言語対応が要るなら ririca-bridge 側にラベルを持たせる改修が別途要る。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）

##### 2026-12-03 18:00 — Plan 0016 v1 の試作と撮り直しの準備
**やったこと**: marketing/ 作成・v1 試作（3b322a5634）。オーナー回答: 別名は misskey.riinswork.space、通知は
受信画面で、Twemoji 表記は説明文の末尾、「作り直して撮って」。variant 全作り直しを background で実行中
（frontends.bak/ に旧版、ログは scratchpad/build-all.log）。dev2 に架空ユーザー 4 人（haru_books ほか、
scratchpad ss/seed-dev2.mjs）。通知はロック画面を HTML で再現（scenes/lock-notifications.html、
captions の raw に "scene:" で指定）。台帳の整備は ss/prep-ledger.mjs <UDID>（アプリを止めてから。
dev2 の 2 アカウント追加・dev1 を 2026.11.1 固定・別名 misskey./social.riinswork.space）。
**次の自分へ**: ビルド完了 → build:shell → upload-sourcemaps → sync → シミュレータ 2 台に再インストール →
prep-ledger → 撮影（store/screenshots 上書き）→ render.mjs → コミット。
**気になっていること**: 撮影後 dev2（db-stats-widget の環境）を止めるかはオーナーに確認

##### 2026-12-03 19:00 — 撮り直しと v1 の描き直しが完了（c0f4318022）
**やったこと**: 全 variant 作り直し（12/12。io は fork 69bda8c18a の vite.config.ts が io の sourcemap: true と衝突 →
「hidden 指定時だけ hidden、ほかは io のまま true」で解いて rerere に記録）。build:shell → ソースマップ 12 本を Sentry へ。
サブエージェントが素撮り 10 枚を撮り直し、render.mjs で v1 を描き直した。
**次の自分へ**: 未 push: ririca-main-* 12 本（fork、force）と 2.0。TestFlight / FAD 未配布。dev2（db-stats-widget）は起動したまま。
iPhone の 07 はアプリ内の ActionSheet（URL スキーム経由）で撮った。共有シート拡張の画面は別物（汎用アイコン）。
**気になっていること**: iPad の 02（アカウント切り替え）はポップアップが小さく弱い。zsh の `set -- $f` は単語分割しない（引数が空になった）

##### 2026-12-03 17:40 — push・配布と審査提出の準備に着手
**やったこと**: fork の ririca-main-* 12 本を force push、2.0 を push（925fabb4b9）。TestFlight ビルド 19、
FAD に APK（152MB）を配布（2 名）。AAB も android/app/build/outputs/bundle/release/ にある。
フィーチャー グラフィックと 512 アイコン（5df6a7c1a1）。審査提出: App Store は asc CLI（/opt/homebrew/bin/asc。
Keychain の既定プロフィール＝fastlane/.env と同じキー 5K8JZ53AD9。app ID 1659214999。配信中は 1.6.0）で
2.0.0 を準備するサブエージェント、Play は Chrome で下書き保存までのサブエージェントが稼働中。どちらも提出はしない。
**次の自分へ**: 2 つの報告を確かめ、オーナーに残り（パスワード入力・App のプライバシー・レーティングの送信・
提出の判断）を伝える。Play の AAB は 12/4 12:11 以降（アップロード鍵のリセット）。
**気になっていること**: Play API 用の鍵を探す fd はクラシファイアに止められた（回避しない）

##### 2026-12-03 18:30 — 審査提出の準備は「オーナー操作待ち」まで
**やったこと**: App Store 2.0.0 を asc で準備（文面 ja/en・スクショ・審査メモ・サポート URL 修正・年齢制限 10 問・ビルド 19 紐付け。
validate の blocking 0）。Play は Chrome で掲載情報・データ セーフティ・アクセス・金融/健康の申告を保存、旧 1.6.1 リリースを
破棄（オーナー指示）。オーナー操作の画面 6 枚を Chrome のタブで開いた。wasurenainder から asc スキルと knowhow 4 本（1a43bd6d9d）。
**次の自分へ**: 残りはオーナー: パスワード 2 か所・App のプライバシー（今「収集なし」）・AI アセット申告・子どもの安全基準
（公開 URL が要る）・事業者ステータス・提出。AAB は 12/4 12:11 以降。未 push: 5df6a7c1a1 以降。
**気になっていること**: Play は管理対象の公開がオフで、クイック チェック後に自動で審査送信されうる

##### 2026-12-03 19:40 — 公開前の最後の手直し（Riricaメニュー）
**やったこと**: タブを アカウント/通知/ログイン に（97c3071f28。2FA の passkey 分岐を確認コードで通す修正込み）、
ログインタブを 2 ボタン始まりに（48f06fdde6）。子どもの安全基準のページを riinswork.space に公開（fruitriin b3a7b26）。
App Store: App のプライバシー公開・新機能の文面差し替え・validate blocking 0。Play: 旧ログイン組の削除・en-US 差し替え。
いまサブエージェントが「2 ボタンを画面中央」「通知の許可をログイン後に」「リリカ背景を右下」を実装中。
**次の自分へ**: 手直しが終わったら、push → ビルド 20 を TestFlight / FAD → App Store 2.0.0 の紐付けを 20 に →
審査メモ（App Store・Play・docs/store-listing.md・store/listing/notes.txt）を新しいログイン手順に。オーナーの了承待ち。
**気になっていること**: dev1 に試験ユーザー totptest01 が残っている。dev2 は起動したまま

##### 2026-12-03 19:52 — App Store 2.0.0 を審査に提出（ビルド 20）
**やったこと**: Riricaメニューの手直し（89e907a138・50c914630e・c451b91d53・2d4341f64f）を入れたビルド 20 を
TestFlight / FAD に配布。Riricaメニューの画面を撮り直し（bc25a16d8f）、App Store の画像・審査メモ（新しいログイン手順、
ja+en）を更新、ビルド 20 を紐付けて asc review submit（submission 8e1b62d4…、WAITING_FOR_REVIEW）。
Play は 6 枚目の画像とログイン手順（500 字上限のため短縮版）を更新済み。
**次の自分へ**: Play は 12/4 12:11 以降に AAB（ビルド 20 相当の versionCode を確認）で内部テスト or 製品版のリリースを作り、
store/listing/play-release-notes.txt を貼って審査に送信。App Store の審査結果を待つ。
**気になっていること**: Play の管理対象の公開がオフ。versionCode が 20000 固定のままなので Play 提出前に上げる要否を確認

##### 2026-12-04 11:15 — App Store 2.0.0 が承認・配信。2.0.1 (22) を TestFlight へ
**やったこと**: 通知タップで受信アカウントに切り替え PWA と同じ画面を開く（e59bc542f0、relay b5c947a1 デプロイ済み）。
TestFlight へ上げようとして「train 2.0.0 is closed」→ 2.0.0 が承認され自動配信済み（READY_FOR_DISTRIBUTION）と判明。
MARKETING_VERSION を 2.0.1（6 か所）に上げ、ビルド 22 をアップロード。
**次の自分へ**: Play の AAB 提出（12/4 12:11 以降。versionCode と versionName も 2.0.1 系に合わせるか確認）。
Sentry の release は package.json の version（2.0.0-alpha.0）のままなので、上げるならソースマップも上げ直す。
**気になっていること**: 通知タップの Android 実機確認がまだ

##### 2026-12-04 13:30 — Google Play に 2.0.1 (20001) を製品版で審査に送信
**やったこと**: Android を 2.0.1 / 20001 に上げて AAB を作り、Play Console で製品版リリース（完全公開・全対象国）を作成、
変更 11 件（リリース・掲載情報 ja/en・データ セーフティ・健康アプリ・事業者ステータス）を審査に送信。状態「審査中の変更」。
AAB は Chrome 拡張の file_upload が 10.4MB 上限のため、10MB × 16 に分けてページ内で結合して渡した（SHA-256 一致を確認）。
警告: minSdk 22→26 で対応端末が 2,812 台減、ネイティブのデバッグシンボル未アップロード。
**次の自分へ**: 審査結果待ち（通常 7 日以内）。否承認ならポリシーのステータスから見る（1.x の削除の帯が残っている）。
**気になっていること**: scratchpad の aabparts/（約 155MB）は削除が権限で止められたまま

##### 2026-12-04 13:40 — エラー報告を既定オンに（OTA と同じリリースで出す）
**やったこと**: App Store 公開後の監視で、オプトインでは報告がほぼ届かないと分かった（オーナー判断で既定オンへ）。
`'off'` 以外は送る・既定オンの案内を一度だけ・アカウントゼロでもパネルを出す・version 2.0.1（Sentry の release 用）、
ポリシー（同梱・fruitriin）・説明文・申告の下書きを書き換え（feat/error-reporting-opt-out）。
Sentry の定期監視タスク missririca-sentry-watch（1 日 5 回、slack-send で報告、~/.cache/missririca-sentry-watch/）を作成。
**今の見立て**: OTA セッション（Plan 0017）と合意: この変更は OTA で配らず、OTA 機能を入れたストアのリリースと同時に出す。
ストアの申告（App Store のプライバシー表示は変更不要、Play のデータ セーフティは「任意」のまま）と説明文も同じタイミングで。
**次の自分へ**: リリースの版番号は OTA 側のバンドルの版の決定待ち。ストアの説明文の差し替えは下書きまで（審査送信はリリース時）。
**気になっていること**: Play の説明文の保存済み変更は、次に「審査に送信」したときに一緒に出る（リリース前に別件で送信しないこと）

##### 2026-12-04 — Plan 0017 のスパイク完了（Capacitor Updater 9.0.1）
**やったこと**: spike/live-update（d41c2c10c8）で、手動モード・ロールバック・manifest 差分（1 ファイルだけ取得）・署名を確認。
結果は Plan 0017 と knowhow capacitor-updater-self-hosted.md（2a60bb74de）。バンドルの版は `<ストアの版>+ota.<日付>.<n>`
（Sentry 監視セッションに共有済み。向こうは release を 旧/ストア/+ota の 3 種で扱う）。新しい fork の対応も OTA で配る方針を追記。
**次の自分へ**: 本実装の前にオーナー判断待ち: 空き容量チェック（ファイル数×100KB×2 → 約 6.3GB 要求）を (a) プラグインに手を当てて
実サイズで判定＋Capgo へ提案、で進めるか。Android は版ごとに約 410MB コピーするので古い版の削除が必須。
次のストアのリリースは OTA の本実装と同時（オーナー方針）。
**気になっていること**: iPhone 17 シミュレータと missririca-dev AVD にスパイクの名残

##### 2026-12-04 15:35 — 更新サーバーの本番準備・API キーの制限・サーバー欄の下見
**やったこと**: feat/live-update を 2.0 にマージ。本番の署名鍵 prod-2026-12（~/.keystores/missririca-ota、1Password 保管済み）を
アプリに入れ指紋を登録（fae7159924）。cf CLI で R2 バケット・KV を作り、ADMIN_TOKEN を登録して updater をデプロイ（39693b8c05、
https://missririca-updater.riinsworkspace.workers.dev）。サーバー欄の下見（c5f748530d。gamelore.fun は misskey.gamelore.fun の
トップへ 301 でパスを落とす）。公開リポジトリの整理（4de72a0c71）。Firebase の Android キーに Android アプリの制限
（パッケージ小文字 + 署名 3 つ。Play 署名 EE:80…、アップロード 47:49…、デバッグ 22:00…）。Installations API で正しい署名 200・偽 403 を確認。
実機: iPhone（Lanner）にデバッグ直送、Pixel 5a はデバッグ版（既存がデバッグ署名だったため。リリース版は署名違いで入らない）。
**次の自分へ**: 実機で gamelore.fun の下見と、通知の登録（API キーの制限後）を確認。そのあと 2.0.1 (23) をストアに出して最初の OTA 配信。
**気になっていること**: iOS・Browser の Firebase キーは制限なしのまま（iOS のキーは GoogleService-Info.plist で git 管理外）

##### 2026-12-04 17:30 — 2.0.2 (23) を TestFlight / FAD、OTA を beta に 2 本
**やったこと**: 版を 2.0.2 にそろえ（83a146eae9）TestFlight 23・FAD 20002。beta のビルドに ios:23 / android:20002 を登録。
OTA 1 本目 2.0.2+ota.20261204.1（同梱と同じ中身、初回 194MB）、2 本目 .2（io を mhq.3k に作り直し＋Android の戻るボタン 8f7b507cfb）。
2 本目で R2 に上がったのは 1,187 件・12.1MB だけ（21,285 件は再利用）＝差分の配信が回っている。3 ボタンナビの余白・帯の色（179bf7c443、ネイティブ）。
captcha の案内・UA の名乗り（d3998d90b3・7a292d5f35）。
**次の自分へ**: 実機で OTA の切り替えを確かめてもらう → 審査の前に beta の登録を外し hold ios:<審査のビルド> → 両ストアの審査
（評価のリセット・説明文の差し替え）。3 ボタンナビの直しを入れるなら次のビルド（24 / 20003）で出す。
**気になっていること**: Android の 3 ボタンのアイコンの明暗（エミュレータではランチャーが描くため効かなかった）

##### 2026-12-04 18:10 — 2.0.2 を両ストアの審査に提出
**やったこと**: iOS 24 / Android 20003（3 ボタンナビ・戻るボタン入り）を TestFlight / FAD。updater で beta に ios:23,24 / android:20002,20003、
hold に ios:24 / android:20003（審査中は OTA を配らない）。App Store 2.0.2（2.0.1 の作りかけの版を 2.0.2 に改番）に文面・ビルド 24、
評価のリセット（asc は Web セッションが要るため Chrome で選択）→ asc review submit（13df7da6…、WAITING_FOR_REVIEW）。
Play 2.0.2 (20003) を製品版で審査に送信。新機能の文面は store/listing/*-2.0.2.txt。
**次の自分へ**: 承認後に hold を外し、OTA（.2）を `promote 2.0.2+ota.20261204.2 --remote` で production へ。
Play の説明文は古いまま（別セッションの下書きが残っていなかった）→ 新しい ja-desc / en-desc に差し替えて審査に送る要。
Play のホームにポリシーの問題が 1 件（未確認）。
**気になっていること**: asc web auth は未ログイン（評価のリセットは Chrome で代替）

##### 2026-12-05 00:10 — メンションのアイコン・Sentry のフィルタ・OTA .4（beta）・Android の通知画像の調査
**やったこと**: 本文中のメンションのアイコン（MkMention の /avatar/@user@host）が 404 → シェルの画像救済に /avatar/ を追加（66bde8f29c）。
Sentry チェックのたびにフィルタを検討する決まりを CLAUDE.repo.md に（96ce9abec0）。noise-filter.js で AiScript のエラーと
開発・検証の環境（environment=web・接続先 localhost 系）を送らない（34fe912862。送りたいときは localStorage ririca:sentryDevReports=on）。
検証由来の issue 12 件と N を解決、Z を無視。OTA `2.0.2+ota.20261204.4` を beta に（新規 4 ファイル・0.3MB）。
.3 は別セッションが 22:12 に production へ出していた（yami・Riricaメニュー手直し・io のログインの CapacitorHttp 化を含む）。
gamelore の利用者の Android で GIF 絵文字のリアクション画像が付かない報告: リレーは URL を正しく解決（KV に GIF の URL）、
配信元も Dalvik UA で 200。オーナーの Pixel 5a では GIF でも付く → 端末側（Xiaomi らしい。裏での通信の制限）と見立て。
**次の自分へ**: .4 の実機確認後に promote。リレーの Workers Logs（observability）は未有効（提案中）。
**気になっていること**: 2.0.2 の審査結果待ち（hold: ios 24 / android 20003・20004）

##### 2026-12-05 04:40 — Sentry の 10 件をトリアージ・Android のクリップボード対応を 2.0.3 で TestFlight / FAD へ
**やったこと**: X（yami）・R（io.3k）・12（AiScript）を解決、V と T を統合（T に残った）。14（設定の読み込みで PNG を選んだ）・
W（チャットの scrollTop）・Y（AudioContext の二重 close）は Misskey の画面の不具合でアーカイブ候補（オーナーの返事待ち）。
13（voskey.icalo.net）は 2026.11.1 に落ちて動いているので記録用に残す。MISSRIRICA-11 は Android の WebView が readText を
常に拒否するのが原因 → @capacitor/clipboard を入れ readText を差し替え（src/shell/clipboard.js、7de082c394）。
オーナー指示「リリースはしない、TestFlight と Distributed まで」。審査中の 2.0.2 と分け、2.0.2 向け OTA で同梱のシェルを
上書きされないよう版を 2.0.3（Android 20005）に上げた。エミュレータで readText → ネイティブの文字が読めることを確認。
FAD 20005 配布済み、Sentry のソースマップ（missririca@2.0.3）送信済み、TestFlight はレーン実行中。
**今の見立て**: 2.0.3 には OTA の版が無いので、2.0.3 の端末は同梱のまま動く（updater は native の版で絞る）。
**次の自分へ**: 2.0.3 をストアに出すときは、2.0.2 の承認を待ってから。2.0.3 向けの OTA を出すときは ota-publish が
package.json の版（2.0.3）で組む点に注意（2.0.2 の端末向けの OTA を出すなら版を一時的に戻す必要がある）。
**気になっていること**: package.json が 2.0.3 になったので、2.0.2 向けの OTA（.5 以降）をこの作業ツリーから出すと 2.0.3 向けになる

##### 2026-12-05 05:30 — Sentry 19 件のトリアージ・fetch-rss の付け替えと通信失敗の診断（b880002c86）
**やったこと**: fetch-rss（1A・1B・1D）はシェルのオリジン宛ての /api/ を接続先へ付け替えて解消（エミュレータで実フィードを確認）。
misskey.io の Failed to fetch（15・S・7・M）は Android 2 台（XQ-DQ44・SC-52B）＋ iOS 1 台に集中し、同梱・OTA のどちらでも起動できない。
curl では CORS 正常なので、Cloudflare のチャレンジ（IP 次第）を疑い、失敗時にネイティブで /api/meta を問い合わせて
cf-mitigated・acao を起動エラーの詳細に残す診断を入れた。seiran.org は Misskey ではない独自実装（1.0.27）で CORS なし → アーカイブ。
K・1C は解決。OTA にはまだ出していない（.5 を beta に出すかはオーナー確認待ち。出すときは `--native 2.0.2`）。
**次の自分へ**: 診断入りの OTA が届いたら、7 / M の details の「診断 misskey.io」行で原因を確定させる。io は io.3o が出ている（18）。
**気になっていること**: チャレンジだった場合、ネイティブ通信でも越えられない。cf_clearance をどう得るかが次の論点

##### 2026-12-05 12:35 — 2.0.2+ota.20261205.1 を production に（RSS の付け替え・通信失敗の診断・.4 の中身）
**やったこと**: オーナー「2.0.2 向けのシェルはパブリッシュしちゃおう」で `publish --remote --native 2.0.2 --promote --sentry`。
新しいファイルは 6 件だけ。/check で iOS 24・Android 20004 → .20261205.1（production）、2.0.3 → なし を確認。
「Misskey に戻る」はストア版（iOS 24・Android 20003/20004）のビルド後のコミットで、production の .3 には入っていた
（配信物を公開鍵で復号し 48527c1670 と一致を確認）。zsh では `$c:src/...` が置換の修飾子になるので `${c}` と書く。
**次の自分へ**: 7 / M の起動エラーの details に「診断 misskey.io（ネイティブ）→ …」が載ったら原因を確定。tempura PR #757（Ririca 向けの修正）は tempura の variant の作り直しで取り込む。
**気になっていること**: なし

##### 2026-12-05 13:30 — misskey.io に Android からログインできない件の原因（Referer）と OTA .20261205.2
**やったこと**: エミュレータの WebView に CDP（adb forward → webview_devtools_remote_<pid>）で入り、Network の記録から
misskey.io の Cloudflare が `Referer: https://localhost/` のプリフライトを 403 の HTML で拒んでいると特定
（curl で Referer だけが原因と確認。`capacitor://localhost/` も 403 なので iOS も同じ）。シェルの index.html に
`<meta name="referrer" content="no-referrer">`（298fa43e68）。エミュレータで /api/meta 200・io の visitor 表示を確認。
オーナー「両方出して」でアカウント切り替えの修正（484edcda73）とまとめて `2.0.2+ota.20261205.2` を production に
（新しいファイル 4 件・0.2MB）。/check で iOS 24・Android 20003/20004 → .20261205.2、2.0.3 → なし を確認。
**次の自分へ**: Sentry の 15・S・7・M（misskey.io の Failed to fetch）が止まるかを見る。2.0.3（TestFlight 25 / FAD 20005）の
同梱シェルには Referer の修正が入っていないので、2.0.3 をストアに出す前に作り直す。
**気になっていること**: 実際のログイン（本番 misskey.io）は未確認。利用者の実機で確かめてもらう

##### 2026-12-05 15:30 — Sentry 18 件のトリアージ・/client-assets/ の同梱（OTA .20261205.3）・io を mhq.3q で作り直し中
**やったこと**: /client-assets/（効果音・バブルゲーム・チュートリアルの画像）がシェルのオリジンで全部 404 だった（1W 468 回・1X・1N）。
接続先の /client-assets/ は CORS なしで fetch できないので、build-shell が全 variant の ririca-main-<flavor> の
packages/frontend/assets を重ねて www/client-assets/（約 9MB、frontends/client-assets/ にキャッシュ）に同梱（cec84d5c2a）。
オーナー「両方やって／ライブアップデートで直せるものはパブリッシュしちゃって OK」で `2.0.2+ota.20261205.3` を production に
（148 件・7.9MB）。Sentry: 15・1Q・1J は --in .20261205.2、1A・1B・1D は --in .20261205.1、11 は --in 2.0.3 で解決、N は解決。
1R・1M（MkCondensedLine の ResizeObserver が消えた要素で null）と T（画像ビューアの動画で NotSupported）はアーカイブ。
io の variant を io/main（mhq.3q）で作り直し中（旧成果物は frontends.bak/io、ログは scratchpad/build-io.log）。
**次の自分へ**: io のビルドが通ったら build:shell → OTA を production（--native 2.0.2）。2.0.3 の同梱シェルには
Referer の修正・client-assets が入っていないので、ストアに出す前に作り直す。
**気になっていること**: 6（favskey の mistems で起動時 reading 'accounts'、1 台）と 1S（iPad の NotAllowedError）は様子見
**追記（15:40）**: io を io/main（mhq.3q）で作り直し（統合はコンフリクトなし、fork の ririca-main-io を force push 5d830069b6）、
エミュレータで misskey.io が mhq.3q で開くのを確認して `2.0.2+ota.20261205.4` を production に（1,256 件・14.2MB）。

##### 2026-12-05 16:30 — バグ報告・要望のフォームと、io で同梱に戻って見える件
**やったこと**: オーナー案の問い合わせフォームを、エラー報告のパネルの中に Sentry の captureFeedback で実装（059bd3b631）。
エラー報告オフの端末はフィードバック専用の初期化（エラー・記録・セッション・ネイティブを止める）で送る。Web（オフ）と
エミュレータ（オン・ネイティブ経由）から送って MISSRIRICA-25・26 に届いた（どちらも Sentry 側で自動的にアーカイブ扱い。
理由は未確認＝スパム判定の可能性）。io で「同梱に戻る」件: (1) トーストが OTA でも「同梱の …」と出ていた、
(2) アプリ本体の更新で同梱に戻ったあと 1 時間は確認しなかった → 同梱の版なら間隔を無視（コミット済み）。
**次の自分へ**: フォームはシェルの新機能なのでストア（2.0.3 の作り直し）で出す。間隔の修正は同梱のシェルで効くので
これもストア経由でないと効かない（OTA で配っても、同梱に戻った端末は同梱のコードで動く）。2.0.3 の作り直しの時期をオーナーに確認。
**気になっていること**: Sentry のイベントに市町村レベルの地域（geo）が付いている（ip_address: null でも付く）。
プロジェクト設定の「IP アドレスを保存しない」で止められるか、オーナーに確認する

##### 2026-12-05 16:45 — 2.0.3 のリリース作業（オーナー「そろそろリリースすっか！」）
**やったこと**: ポリシーにフォームを追記（同梱 c790707b4e・fruitriin 3c01886 公開済み）、Android 20006、文面（8407426336）。
ASC に 2.0.3 版を作成（2.0.2 から文面をコピー、whatsNew を ja/en 差し替え済み）。TestFlight 26 をレーンで送信中。
Android の AAB/APK（20006）はビルド済み。フォームの申告漏れに気づき、PrivacyInfo.xcprivacy に
カスタマーサポート・メールアドレス・名前（結び付けあり）を足し、docs/store-listing.md の表も更新（未コミット）。
**次の自分へ**: 26 のレーンが終わったらマニフェスト入りのビルド 27 を組み直して審査に出す（26 は TestFlight 用）。
App のプライバシーの更新は ASC への Chrome ログインが切れているのでオーナー操作待ち。Play はログイン済み
（デベロッパー アカウントの選択画面から）。FAD に 20006 を配布 → Play 製品版に AAB・リリースノート
store/listing/play-release-notes-2.0.3.txt・データ セーフティにフォーム分 → 審査に送信。最後に OTA の hold。
**気になっていること**: 新しい Sentry の 21・23・24 は未調査

##### 2026-12-05 17:00 — 2.0.3 を Play の審査に送信・iOS 27 の処理待ち
**やったこと**: FAD に 20006 を配布（2 名）。Play のデータ セーフティにフォームの分（名前・メールアドレス・
その他のユーザー作成コンテンツ。収集のみ・任意・アプリの機能）を保存し、製品版 20006 (2.0.3) を完全公開で作成、
2 件の変更を審査に送信（クイック チェック後に自動送信）。TestFlight 26（マニフェスト前）と 27（マニフェスト入り）を
アップロード。OTA の hold を ios:27 / android:20006 に（hold は 1 回に 1 プラットフォームずつ）。
AAB の分割アップロードの手順を knowhow play-console-large-aab-upload.md に。
**次の自分へ**: 27 の処理が終わったら ASC 2.0.3 に紐付け → validate。App のプライバシーは ASC のログインが
切れていてオーナー操作待ち（カスタマーサポート・メールアドレス・名前を「ユーザに関連付けられた」で追加）。
更新後に asc review submit。承認後に hold を外す。
**気になっていること**: Sentry の 21・23・24 は未調査。scratchpad の aab203/（約 180MB）が残っている

##### 2026-12-05 17:05 — App Store 2.0.3（ビルド 27）を審査に提出
**やったこと**: オーナーのログイン後、2.0.2 のリセット設定は「リセット」になっていたのに ASC は 169 件・リセット日なし
（Apple 側で効かなかった）と確認。2.0.3 は専用の小窓で「リリース時に評価をリセット」を保存。App のプライバシーに
名前・メールアドレス・カスタマーサポート（関連付けあり・アプリの機能・トラッキングなし）を公開。ビルド 27 を紐付け、
validate（blocking 0）→ asc review submit（submission 36b93195…、READY_FOR_REVIEW）。
別セッションがサーバーアイコン（fork ririca/standalone-frontend 592f617bdc、未 push）を実装。
**次の自分へ**: 両ストアの審査結果を待つ。承認後に OTA の hold（ios:27 / android:20006）を外す。2.0.3 の公開後、
評価のリセットが効いたか（lookup の userRatingCount と ASC の評価とレビュー）を確かめる。効かなければ Apple に問い合わせ。
サーバーアイコンは push と variant の作り直し → OTA（2.0.2・2.0.3 向け）でオーナーと段取りを決める。
**気になっていること**: Sentry の 21・23・24 は未調査

##### 2026-12-05 17:30 — サーバーアイコン（ヘッダー・投稿フォーム）と、共有をタイムライン上の投稿ダイアログで開く
**やったこと**: fork ririca/standalone-frontend に 592f617bdc（MkStandaloneServerIcon。standalone のときだけヘッダーの自分のアバターと
投稿フォームのアカウントボタンの左に /api/meta の iconUrl か接続先の favicon）と 1c1e1a3ee8（utility/standalone-share.ts。起動時に
__ririca.takePendingShare() を受け取って os.post() を開く。main-boot.ts の if ($i) 直後に動的 import）を push。13 variant を統合し直し
（MkPostForm・MkPageHeader・main-boot のコンフリクトを scratchpad の resolve-icon.py で解いて rerere に記録）、ビルド・force push・
build:shell・ソースマップ（missririca@2.0.3）まで。シェル側（routeShare を / へ、受け取られなければ 6 秒後に /share へ）は
シェルの新機能なのでブランチ feat/share-timeline（e3ef4968f2、worktree ../missRirica-client-wt-share）に置き、2.0 には入れていない。
Web（dev2、Playwright 390x844）でヘッダー・投稿フォーム・/share・iconUrl あり・共有ダイアログ・口の無い variant の /share 落ちを確認。
**今の見立て**: www は 2.0 のシェル＋新しい 13 variant。fork の共有フックはシェルが口を出すまで何もしない（OTA で配っても無害）。
**次の自分へ**: OTA 2 本（--native 2.0.2 --promote --sentry / --native 2.0.3）はクラシファイアに止められたのでオーナー実行待ち。
出したら /check?platform=ios&native=2.0.2&build=24 で新しい版を確認。feat/share-timeline は次のストアのリリースでマージする。
**気になっていること**: rerere の誤った解き方（main-boot の起動フックが if の中に入った）を一度記録してしまい、rr-cache の該当 1 件を消して解き直した。
解き方の自動化は「ours に足すだけ」でも位置を誤りうるので、統合後に差し込み位置を全ブランチで grep して確かめること
**追記（OTA）**: オーナーがターミナルで 2 本実行。`2.0.2+ota.20261205.5`（production、新しいファイル 14,468 件・144MB）と
`2.0.3+ota.20261205.1`（production、新しいファイル 3 件）。/check: iOS 2.0.2 (24) → .20261205.5、iOS 2.0.3 (25) → 2.0.3+ota.20261205.1、
hold 中の iOS 27・Android 20006 → なし。ソースマップは両 release に 13 variant 分送信済み

##### 2026-12-05 18:00 — shrimpia の variant を OTA で配信（14 本目）
**やったこと**: 別セッションが shrimpia（mk.shrimpia.network、shrimpia/misskey。版 2026.11.1.sh-1）の variant を追加
（c0823aa0ef、fork の ririca-main-shrimpia・base-shrimpia を push）。配信はクラシファイアに止められたため、オーナーがターミナルで 2 本実行:
`2.0.2+ota.20261205.6` と `2.0.3+ota.20261205.2`（どちらも production、2.0.3 側の新しいファイルは 3 件・0.2MB）。
/check: iOS 2.0.2 (24)・Android 20004 → .20261205.6、iOS 2.0.3 (25/26)・Android 20005 → 2.0.3+ota.20261205.2、
hold 中の iOS 27・Android 20006 → hold。ソースマップは両 release に 14 variant 分送信済み。
**次の自分へ**: 両ストアの審査結果待ち（App Store 2.0.3 ビルド 27・Play 20006）。承認後に hold を 1 プラットフォームずつ外し、
App Store の評価のリセットが効いたかを確かめる。feat/share-timeline は次のストアのリリースでマージする。
**気になっていること**: fish では `VAR=~/path` の `~` が展開されない（`env OTA_KEY_DIR=~/...` が ENOENT）。オーナーに渡すコマンドは `$HOME` で書く

##### 2026-12-05 18:30 — Sentry 17 件のトリアージ（サブエージェント 2 本、読むだけ）
**やったこと**: 生データは scratchpad/sentry/・scratchpad/triage2/。主な見立て: 1Q は Referer ではなく io の `/api/usage`（プリフライト 400・CORS なし、curl で確認）。
io の `/notes/<id>.json`（ストリーミング TL の本文取得）も CORS なしで失敗＝io で TL のリアルタイム更新が入らない見込み。
M は Android の 1 台が同梱 2.0.2 のまま OTA を取り直さない（20006 の公開で解消）。24 は本家 MkAutocomplete.vue:310 の `?? []` 漏れ。
ネイティブのイベントは dist 付きでソースマップが一度も当たっていない（upload-sourcemaps.mjs が --dist を渡さない）。
scrubUrl が相対 URL のクエリを素通し・`http.query` も伏せていない（プライバシー）。recommendVariant の点数が年またぎで誤る（2024.11 に 2026.11.1）。
**次の自分へ**: オーナーの判断待ち: シェルの修正（プライバシー・io の 2 件・dist・判定の点数・ApiError の題名）→ OTA、Sentry の resolve/archive、24 の直し先（fork か本家 PR）。
**気になっていること**: M の端末が OTA を取り直さない原因は未特定。次のストア版で OTA の取得失敗を報告したい

##### 2026-12-05 18:45 — トリアージの対応（シェル 5 コミット・Sentry の整理・本家 Issue の下書き）
**やったこと**: 210c470f52（相対 URL・http.query を伏せる）、6a39b28cad（JS のイベントの dist を外す）、7d12fd1d5a（ApiError の題名）、
81a6e70c2c（近い版を通しの月数で）、fbbba53368（io の /notes/<id>.json をネイティブで・/api/usage を 204）。test 88 件・lint・build:shell 通過、
2・3 は Android エミュレータの misskey.io（visitor）で確認。Sentry: 20・19・1W・1X（.3 の release が無いので .4）・R・1K・18・16 を解決、13 件をアーカイブ。
24（本家 MkAutocomplete）は Issue の下書き docs/upstream/misskey-autocomplete-mfmparam.md（起票はオーナー）。
**次の自分へ**: OTA（--native 2.0.2 と 2.0.3）はオーナー実行待ち。配信後、モバイルのイベントでソースマップが当たる（packages/frontend/src/... が出る）か、
1Q が止まるかを確かめる。.3 は Sentry に release が無い（ソースマップも無い）。
**気になっていること**: 1・4・6 は Sentry に実際に送っていない（単体テストと SDK のコードが根拠）。iOS では動かしていない

##### 2026-12-05 19:00 — iOS の投稿フォームでカメラを選ぶと落ちる（オーナー報告）
**やったこと**: Info.plist に NSCameraUsageDescription が無く TCC で強制終了していた。カメラ・マイクの文言（英語＋ja.lproj/InfoPlist.strings）を 893a89924e で追加
（knownRegions に ja、add_ja_localization.rb は冪等）。シミュレータのビルドと .app 内の文言を確認。Android は撮影の経路が出ず落ちない（エミュレータ）。
**次の自分へ**: ネイティブの変更なので OTA では配れない。App Store 2.0.3（ビルド 27）は WAITING_FOR_REVIEW。取り下げてビルド 28 で出し直すかはオーナー判断。
実機で撮影と許可の文言を確かめる。シェルの修正 5 コミットの OTA もオーナー実行待ち。
**気になっていること**: Android の QR コード読み取りは manifest に CAMERA が無く動かない見込み（未確認）

##### 2026-12-05 20:15 — App Store 2.0.3 をビルド 28 で出し直し
**やったこと**: 27 の提出を `asc review submissions-cancel` で取り下げ（DEVELOPER_REJECTED）、fastlane でビルド 28（カメラの文言＋シェルの修正 5 コミット同梱）。
オーナー実機でカメラ起動を確認。28 を紐付け、validate（blocking 0、既知の警告のみ）→ submit（4e791f91…、WAITING_FOR_REVIEW）。OTA の hold に ios:28 を追加。
**次の自分へ**: 承認後に hold（ios:27・28 / android:20006）を外す。シェルの修正の OTA（--native 2.0.2・2.0.3）はオーナー実行待ち。評価のリセットが効いたか確かめる。
**気になっていること**: Android の Play 20006 にはカメラの文言は無関係（Android は落ちない）だが、シェルの修正は同梱されていない

##### 2026-12-05 21:10 — Sentry 新着 9 件のトリアージ（読むだけ）
**やったこと**: 2K は TCC のカメラの強制終了（ストア 2.0.2 ビルド 24。28 で修正済み、公開後に resolve --in 2.0.3）。1Q は全件 io の /api/usage（修正の OTA が未配信）。
15 は Android の通信失敗の寄せ集め（misskey.io 192 件は Referer 修正前と XQ-DQ44、残りは offline・裏での起動・DNS 失敗）。M・6 も同じ系統＋XQ-DQ44。
2M・2N（・23）は本家 MkCondensedLine の null 参照（1R・1M と同じ）。2H は maniakey（2026.9.1-MA）で 2026.9.1 に落ちて正常。生データは scratchpad/sentry/。
**次の自分へ**: オーナー判断待ち: 裏で起動して全部失敗したときは救済画面・報告を出さずに前面復帰／オンライン復帰で読み直す（OTA）、起動エラーの fingerprint を原因の種類で分ける、
2P を 15 に統合・2M/2N/23/2H をアーカイブ。シェルの修正 5 コミットの OTA はオーナー実行待ち（updater は 2.0.2 → .6、2.0.3 → .2 のまま）。
**気になっていること**: XQ-DQ44 が OTA を取り込まない理由は未特定

##### 2026-12-05 21:40 — maniakey の variant・Sentry 整理・OTA を取り込めない端末の調査
**やったこと**: オーナー了承（別セッション経由）で 3 件を並行。maniakey（Otaku-Social/maniakey main、2026.9.1-MA）の variant を cd93116264（fork ririca-main-maniakey・base-maniakey を push）。
Sentry: 2P を 15 に統合、2M・2N・23・2H をアーカイブ。OTA を取り込めない端末: 長時間同梱は XQ-DQ44（11 時間以上）、同梱のまま途絶えた端末 4〜5 台、release health で毎時 5 台前後が同梱 2.0.2。
見立て: (1) ストア 2.0.2 の同梱シェルは同梱でも 1 時間の確認間隔を守る（間隔無視の b81749a15d は OTA と 2.0.3 のみ）、(2) 取得途中の読み直しで next() が呼ばれず cleanupBundles が消す、
(3) Android の取得失敗（数百 MB の複製・Low memory）を観測する手段がない、(4) ロールバックした版は ririca:otaFailed で永久に除外。FAD 20006 は hold のため OTA が届かない。
updater の Workers は observability 無効で過去ログなし。生データは scratchpad/ex1.json・sess.json。
**次の自分へ**: 起動エラーの扱い（裏での起動・オフライン・DNS 失敗は救済と報告を出さず読み直し、fingerprint を原因の種類で）を実装中のエージェントの結果待ち。
そのあと全体の lint・test・build:shell をやり直し、オーナーに OTA を頼む。2.0.3 に入れたい: 取得済みの版を next() にする・起動失敗時に force で確認・otaFailed に期限・OTA のパンくずとイベント・updater の observability。
**気になっていること**: 2.0.3 は審査中（ビルド 28）。上の OTA の直しは 2.0.4 送りになる可能性

##### 2026-12-05 22:10 — 通信できない起動の扱い（dc042f84d8）。OTA はオーナー実行待ち
**やったこと**: 裏での起動・オフライン・DNS 失敗で API が全部通信失敗なら救済画面と報告を出さず待ちの表示、前面復帰／online で 1 回だけ読み直す
（sessionStorage ririca:bootNetworkRetry、TimeoutError も通信失敗）。起動エラーの fingerprint は ['boot-error', 原因, variant]（M・6・7 には新しいイベントが入らなくなる）。
エミュレータの機内モードで確認。全体の lint・test（100 件）・build:shell（15 variant）通過。
**次の自分へ**: OTA（--native 2.0.2 / 2.0.3）に、シェルの修正 5 コミット・起動の扱い・maniakey が乗る。配信後に 1Q を resolve --in、M・6・7 の扱いを決める。
Sentry の見やすさの案（通信失敗のまとめ・culprit・短い題名・種類の接頭辞・テスト送信の分離・screen タグ）はオーナーの選択待ち。2.0.4 候補: 取得済みの版を next() にする・otaFailed の期限・OTA のパンくず・updater の observability。
**気になっていること**: なし

##### 2026-12-05 22:50 — OTA 2.0.2+ota.20261205.7 / 2.0.3+ota.20261205.3 を production に（Claude が実行）
**やったこと**: オーナーが settings.local.json に `Bash(node script/ota-publish.mjs *)` を追加し、ota-publish は ~/.keystores/missririca-ota/ を既定で読む（0f17eceebd）。
「ストア更新のお知らせ」（965e8396f7〜c395788e82）と Sentry の見やすさ 6 つ（a095267e23・e7d1a16822）の完了後に配信。中身: シェルの修正 5・通信できない起動・maniakey・Sentry の改善・お知らせ。
/check: 2.0.2（24・20004）→ .7、2.0.3（26・20005）→ 2.0.3+ota.20261205.3、28・20006 → hold。ソースマップは両 release に 15 variant。1Q を --in .7 で解決。
**次の自分へ**: updater のデプロイ（store の欄）はオーナー確認待ち。2.0.3 が両ストアで完全公開になったら hold を外し `config --remote --store ios:2.0.3 --store android:2.0.3`。
モバイルのイベントでソースマップが当たるか・[通信] などの題名・screen タグを確かめる。通信失敗の fingerprint が変わったので 15・28・2Q などは新しい issue に移る。
**気になっていること**: 画面のエラーには [画面のエラー] を付けていない（型を変えると既存の issue が割れるため。オーナーに確認）

##### 2026-12-06 02:30 — Android 2.0.3 公開後の hold 外し・新着 4 件
**やったこと**: Android 2.0.3（20006）が公開済みなのに hold が残り同梱のまま動いていた → `--unhold android:20006`（/check で .20261205.3）。iOS 27・28 はレビュー中で hold のまま。
1Q を --in .7 で解決。新着 4 件はどれも本家の画面の不具合: 2Y（チャットの部屋が KeepAlive で残り scrollTop の null、W と同じ）・2V（statusbar-rss が fetch-rss の 422 を確かめず shuffle）・
2W（MkCondensedLine）→ アーカイブ。2R（補完の filter）は 24 を 2R へ統合。モバイルでもソースマップが当たるようになった（io のマップは粗い：sourcemapPathTransform）。
**次の自分へ**: iOS 2.0.3 承認後に hold（ios:27・28）を外す。updater のデプロイ（ストアの欄）はオーナー確認待ち。本家への Issue: 補完（下書きあり）、RSS の 3 ファイル、チャット、MkCondensedLine。
**気になっていること**: io のソースマップの精度

##### 2026-12-06 02:50 — io の投稿フォームのアップロードが終わらない件（37b7252ed2）を OTA で配信
**やったこと**: io の drive.ts の XHR が withCredentials=true（io 独自）→ misskey.io は ACAO * のみで応答が捨てられ、onerror が無いので止まる。
シェルで XHR を包み、別オリジン宛ての withCredentials を外す。オーナーの「配っていいよ」で 2.0.2+ota.20261206.1 / 2.0.3+ota.20261206.1 を production に（ソースマップ 15 variant）。
**次の自分へ**: オーナーの実機（iOS・misskey.io）でアップロードが終わるか確かめてもらう。iOS 2.0.3 承認後に hold（ios:27・28）を外す。updater のデプロイはオーナー確認待ち。
**気になっていること**: WebKit での確認はまだ（Chromium のみ）

##### 2026-12-06 09:50 — iOS 2.0.3 の公開で hold を外す・Sentry 新規 6 件の調査
**やったこと**: iOS 2.0.3 が App Store で公開（評価件数 0＝リセットが効いた）。`--unhold ios:27`・`ios:28`、/check で両方 2.0.3+ota.20261206.1。
Sentry 6 件をサブエージェントで調べた（読むだけ、生データは scratchpad/sentry6/）。31 は MiAuth の権限の表に write:clip-favorite などが無い、
30・2S は自動で選んだ variant をログイン時にしか選ばず起動時に選び直さない（30 は Sharkey 2025.4.7）、2S は 2024.11.0 に notes/show-partial-bulk が無い、
2X は本家の promiseDialog の catch 漏れ（ALREADY_CLIPPED）、2T は WebKit の IDB 切断（2.0.0 のストア版）、2Q はオフラインのエミュレータ。
**次の自分へ**: オーナー判断待ち: (1) MiAuth の権限を補う (2) 起動時に variant を選び直す (3) 2025.4.x の variant (4) IDB 切断で読み直し (5) フィルタ（ALREADY_*・エミュレータ） (6) Sentry の整理。
**気になっていること**: updater の deploy（ストアの欄）と --store の設定がまだ（iOS・Android とも 2.0.3 が公開済みになった）

##### 2026-12-06 12:30 — Sentry 対応 1〜6 と fork 10 本・io の作り直し、OTA 配信
**やったこと**: Sentry: 2X・2Q 解決、30 アーカイブ。シェル: 起動時に自動の variant を選び直す（c5d9377f58）、IDB 切断で一度読み直す（655e4795d7）、
フィルタ ALREADY_*・シミュレータ（32b5d28b09）、MiAuth の権限に clip-favorite・chat・invite-codes・federation・report-abuse と Sentry タグ token_kind（bb6d34f761）。
variant: fork 10 本（nijimiss・ikaskey・mashiro・hanami・juice・kakurega・kinel・pie・voskey・design。9568ae2682・853bb9b869、fork に ririca-main-*/base-* を push）、
io を io/main（mhq.3r）で作り直し（ririca-main-io を force push 458aa34900）。判定のテスト（163 件）。build:shell で www 25 variant・886MB。
オーナー「全部入ったら OTA 配っていい」で --native 2.0.2 / 2.0.3 を --promote --sentry で配信中。
**次の自分へ**: 配信後 /check で版を確かめ、31・2T を --in で解決。hanami・juice の手直しは統合ブランチに cherry-pick 済みで、作り直すときは build-all-flavors.sh 冒頭の注記どおり積み直す。
nijimiss はソースマップ無し（tsx が見つからない）。rhythmisskey.games（本家 2024.11.0）は見送り（2S は残す）。
**気になっていること**: www 886MB。次のストアのビルドに全 variant を同梱するとアプリが大きくなる（同梱は主要な variant だけにして残りは OTA で取りに行く案を検討）

##### 2026-12-06 13:10 — シェル 4 件・variant 11 本の OTA を production に
**やったこと**: シェル: variant の起動時の選び直し（c5d9377f58）・IDB 切断で一度読み直し（655e4795d7）・フィルタ ALREADY_*／シミュレータ（32b5d28b09）・MiAuth の権限追加と token_kind タグ（bb6d34f761）。
variant: nijimiss・juice・ikaskey・mashiro・hanami・kakurega・kinel・pie・voskey・design と io（mhq.3r）（別エージェント、fork へ push 済み）。rhythmisskey.games は本家 2024.11.0 そのものなので見送り。
`git -C misskey` の決まりを CLAUDE.repo.md に（226b51aa22）。OTA: 2.0.2+ota.20261206.3（.2 は 409 で中途、/check は .3）・2.0.3+ota.20261206.2 を production に。
**次の自分へ**: 31 を --in で解決（イベントが来て release ができてから）。新 variant の起動確認・nijimiss のソースマップ・www 886MB の同梱の絞り込みは未着手。updater の --store 設定も残り。
**気になっていること**: 2.0.2+ota.20261206.2 が 409（version already exists）で失敗した理由は未確認（前のセッションで登録済みだった可能性）

##### 2026-12-06 14:00 — げむすきの利用者のフィードバック 3 件の調査・Sentry の進め方の文書化
**やったこと**: 調査はサブエージェント（読むだけ）。(1) チャットの通知: 本家 PWA は送信者・本文・アバターで出す。relay が newChatMessage を知らず既定文面
（fcm.ts:98、extractSender・resolveNotificationImage・filter も notification 限定）。relay だけで直せる（アンテナ unreadAntennaNote も同様）。
(2) 幻の ❶: シェルの bootApp（launcher.js:1507）が起動ごとに台帳の entry.account（ログイン時の /api/i のまま）で localStorage の account を上書き。
Playwright で再現。直し方は「今の account が同じ id ならそれを土台に token だけ台帳の値」＋台帳へ書き戻し（OTA）。
(3) YouTube 153: Referer 無し。12-05 の meta no-referrer で Android も 153。iOS は capacitor:// から Referer が出ず以前から 153 の見込み。
案は iframe に referrerpolicy（Android）＋https の中継ページ（両 OS、Workers）。CLAUDE.repo.md に Sentry の進め方と variant 積極追加の方針（7273bac2ef）。
io の MiAuth でのメール未設定の警告はサブエージェントが修正中。
**次の自分へ**: オーナーの判断待ち: チャット通知の relay 修正とデプロイ、バッジの修正、YouTube の方式。
**気になっていること**: 別セッションが同時に ota-publish を動かした（12-06 昼）。配信は 1 セッションに寄せる

##### 2026-12-06 16:00 — げむすきのフィードバック 3 件と io のメール警告を直して OTA
**やったこと**: (サブエージェント) 幻の ❶: account-snapshot.js（起動時は今の account を土台に token だけ台帳、台帳へ書き戻し。f99b051914）。
YouTube 153: Worker missririca-embed（embed/、https://missririca-embed.riinsworkspace.workers.dev、4149046857）で中継＋シェルの embed-relay.js（9380428498）、
Twitch は parent=localhost（iOS は frame-ancestors で不可）。ポリシー（08606a5f52・fruitriin 75f1216 push 済み）。
チャット・アンテナの通知を relay に（c331f6a28b、Version 63490d45）。io の MiAuth でのメール未設定バナーを ririca-main-io の手直し a4690fd0c1（a90337b87a に注記）。
OTA 2.0.2+ota.20261206.4・2.0.3+ota.20261206.3（production、ソースマップ 24 本）。test 175・lint OK。
**次の自分へ**: 実機で確かめてほしいこと: YouTube（iOS の capacitor:// からの中継）、Twitch（Android）、チャットの通知の表示、バッジ。io を作り直すときは a4690fd0c1 を積み直す。
**気になっていること**: iOS のルームのチャットは送信者ごとに束ねられる（NSE の conversationIdentifier。ストアで直す）。アンテナの push は今の Misskey が送っていない

##### 2026-12-06 14:30 — Riricaメニューの UI 調整（システムメッセージのタブ・報告の分離・FAQ）。OTA はオーナー確認待ち
**やったこと**: 「バグ報告・要望を送る」と「エラーの自動収集」を別の項目に（返信先の欄・テスト送信・「Sentry 経由」の文言を外した。自動収集オフでもフィードバック専用の初期化で送れる）。
よくある質問に「アイコンのメイドさんはリリカさんですか？」（ririca-icon.png 付き）。タブ「システムメッセージ」: showSystemToast の控えを ririca:systemMessages に 100 件まで残し（途中経過は record: false）、
中の切り替えでチェンジログ（build-shell が CHANGELOG.md を www/changelog.json に）。アプリの更新の知らせ（live-update の version 付き）は「›」でその版の項目へ移って光らせる。
狭い画面（360px）でもタブが 1 行に収まるよう文字の大きさを clamp。test 183・lint OK、Playwright（Chromium）で確認、build:shell は 25 variant に戻した。
**次の自分へ**: オーナーの確認後に OTA（--native 2.0.2 / 2.0.3）。CHANGELOG.md の先頭の版名（2.0.2+ota.20261206.5 / 2.0.3+ota.20261206.4）を publish の版名と合わせる（ずれたら直して組み直す）。
**気になっていること**: プライバシーポリシーには返信先の記述が残っている（同梱 2.0.3 の端末にはまだ欄があるので、過大な申告として残す）

##### 2026-12-06 17:50 — Plan 0019（同梱に無い fork を初回ログインで選んで OTA で取る）を実装
**やったこと**: 規則の署名（ota-publish → catalog.signedRules、シェルは WebCrypto で確認）・Riricaメニューとログイン前の /check・取得の順番待ち・
「準備・取得 NN%・開く」の表示。iOS シミュレータ（同梱 2026.11.1 だけ）で dev1 に初回ログイン → mistems を本番の更新サーバーから取って開いた。
その確認で、プラグイン 9.x のイベントが `updaterEvent` 1 本（{ type, data }）なのに `addListener('download')` で待っていて % が出ないと判明 → 直した
（src/shell/updater-event.js、knowhow capacitor-updater-self-hosted.md に追記）。test 190・lint OK。
**今の見立て**: OTA の前の UI 調整（システムメッセージのタブ等、04d190f3f8）と一緒に配る。CHANGELOG の先頭の項目に 1 行足した。
**次の自分へ**: 直した % 表示をシミュレータで撮る → www を全 variant に戻す（npm run build:shell）→ dev サーバー（4780）と dev1 を止めるか確認 → コミット → オーナーに OTA の可否。
シミュレータのキーボードの並びを英語先頭に変えた（AppleKeyboards。日本語 IME が URL を変換してしまうため）。
**気になっていること**: シミュレータでサーバー欄に日本語 IME が効いたのは、ハードウェアキーボードとして文字を送ったため（欄は inputmode="url" で、画面のキーボードは英字になる）。実害なし

##### 2026-12-06 18:50 — Plan 0019 の実機相当の確認・Sentry 5 件の整理・OTA 2.0.2+ota.20261206.5 / 2.0.3+ota.20261206.4
**やったこと**: iOS シミュレータで初回ログイン → mistems の取得（0%→28%→58%→100%→開いています）→ 起動を録画で確認し、コミット（376d674fed）。
Sentry（別セッション経由の依頼）: 38・39・6 は 1 台の iPhone（同梱 2.0.3、dc042f84d8 以前のシェル）が通信できないまま 3 回起動しただけ、
37 は別端末の本当のオフライン。37 はシェルがネイティブで取る /url・io の /notes/<id>.json の失敗がネイティブのエラーのまま返り、
通信失敗の判定に当たらなかった → TypeError: Load failed (<ホスト>) に包み直した（551e0f0d83）。38・39 解決、3A（juice の notes/create が 500）を
アーカイブ（--until auto）、6 は観察。オーナーの了承で OTA を production に（Riricaメニューの手直し・Plan 0019・37 の直し。/check で両版と signedRules prod-2026-12 を確認、ソースマップ送信済み）。
**次の自分へ**: 37 を `issue resolve MISSRIRICA-37 --in missririca@2.0.3+ota.20261206.4`（版のイベントが届いてから）。
Plan 0019 の本番確認（同梱に無い variant を初回ログインで取る実例）。そのあと「同梱を主要な variant に絞る」の Plan 起案。
**気になっていること**: dev1（mistems-main のコンテナ）と Android エミュレータは起動したまま。シミュレータのキーボードの並びを英語先頭に変えたまま

##### 2026-12-07 — Sentry チェック 33 件の整理・シェルの改善 8+1 コミット・variant 5 本の追加（作業中）
**やったこと**: オーナー「まとめて作って！」。Sentry: 解決 41・35・34・36（--in 2.0.2+ota.20261206.5）・33・13・37（--in 2.0.3+ota.20261206.4）、
アーカイブ 3Z・3Y・15・3Q・3R・3F・2X・3E、--until auto で 40・24・2E・6、3G を 24 に統合。31 は観察、3P・22・32・3K・3J は記録として残す。
シェル（サブエージェント）: d74683354f（AbortError を送らない・同じエラーは 3 件まで）〜 a266b623e6（CHANGELOG の 2026-12-07 の節）、
レビュー（Critical/High なし）を受けて c242c87904（下見に Origin を付けない・ヘッダー空なら CORS を判定しない）。test 213・lint OK。
variant（サブエージェント実行中）: inokashiraskey・haibala・square・mewl・signalsky（`2025-9.0-Fix0` の版の読み取りも）、tempura 2.0.29 の作り直し、hanami の版の名乗り。
**次の自分へ**: variant の報告を確かめる → CHANGELOG に対応サーバーの 1 行 → `npm run build:shell`（全 variant）→ OTA を `--native 2.0.3` と `--native 2.0.2` で
`--promote --sentry`（版名は 2.0.x+ota.20261207.1 の見込み。CHANGELOG と合わせる）→ /check で確認 → 3S・2B・3B・3M・3N・3C・3D・3X・1Y を --in で解決（版のイベントが届いてから）。
6a（CORS の案内）・6b（PERMISSION_DENIED のトースト）は単体テストのみ、実機で未確認。
**気になっていること**: 作業ツリーの script/build-all-flavors.sh の変更は variant のエージェントのもの（コミットは向こう）
**追記（OTA 配信）**: variant 7 本（b692877afb・f1d141160f、fork に push 済み）と blobmoji の救済（733b66eaf5）を足し、www 30 variant で
`2.0.3+ota.20261207.1`・`2.0.2+ota.20261207.1` を production に（初回は複合コマンドでクラシファイアに止められ、オーナーの「ota配布して」のあと単独のコマンドで実行）。
/check で 4 ビルドとも新版・signedRules・variant 30 を確認、ソースマップ送信済み。3S・2B・3B・3M・3N・3C・3D・3X・1Y を --in 2.0.3+ota.20261207.1 で解決。
残: 6a（CORS の案内）・6b（権限不足のトースト）・hanami の不一致が消えたかを実機で確認。mewl は公開ソースが mewl.0 のため不一致の通知が残る。
**追記（mewl の作り直し）**: mewl.me の管理者のノート（misskey.systems/notes/auga2m06i5）でリポジトリが Gitea（gitea.hs-sh.net/misskey/misskey、vmimi_nasubi＝2026.11.1-mewl.4）と判明。
サブエージェントが Gitea 版で作り直し（ec948fc177、fork の ririca-main-mewl 58c47152f8・base-mewl 9983c477c2）、virtualkemomimi.net で visitor 起動を確認。
オーナーの指示で `2.0.3+ota.20261207.2`・`2.0.2+ota.20261207.2` を production に。/check の catalog で mewl が 2026.11.1-mewl.4-ririca.0。

##### 2026-12-07 — にじみすの CORS の誤った案内を修正・サーバー候補と確認コード欄に着手
**やったこと**: iOS の CapacitorHttp の応答から ACAO が見えず、にじみす（ACAO * を返す）で「接続を受け付けていません」と出ていた →
画面（WebView）の fetch で実際に取れるかで判定（739c8c95bf、www 組み済み、CHANGELOG は .20261207.3。**OTA は未配信・オーナー確認待ち**）。
オーナー質問 2 件: (1) CAPTCHA のサーバーで確認コードの欄を最初から出すと、2 段階認証のアカウントは 1 回でログインできる（SigninApiService は
twoFactorEnabled のときだけ captcha を飛ばす。2FA なしは今と同じく止まる）。(2) サーバー候補は非公式リスト servers.misskey.ink の
`/api/v1/instances`（100 件ずつ・ACAO *・1006 件・version と repository_url あり）を採用。オーナー方針で、中継せず適当なタイミングで取得してクライアントに同梱する。
**次の自分へ**: 実装はサブエージェント。並びは「完全一致 > ホスト先頭 > ラベル先頭 > 名前先頭 > 途中」、同順位はユーザー数、台帳のサーバーは先頭。OTA はオーナーの了承後。
**気になっていること**: 45（/api/admin/* の権限不足の案内）・46・M の扱いは未回答のまま

##### 2026-12-07 18:10 — ログイン画面の手直しと docs/design.md、Sentry 5 件の調査中
**やったこと**: サーバー候補（114a865be3・2d510462c4）、captcha のサーバーで確認コード必須（6944677274）、注記の文言と案内の重複削除（7324cedcde・ea7a79f551）、
「ほかの方法でログイン」の前後に罫線（ea7a79f551）、お知らせの括弧書きを外す（beb408eb46）、画面と文言の方針 docs/design.md（a0db832248）。www は 30 variant で組み済み。
Sentry 4B・4A・49・48・47 をサブエージェントが調査中（読むだけ）。
**次の自分へ**: オーナー了承済み「修正できたらシェルの修正と一緒に OTA していい」。調査結果でシェルを直す → test・lint・build:shell → CHANGELOG の .20261207.3 の節 →
`node script/ota-publish.mjs publish --remote --native 2.0.3 --promote --sentry`、続けて `--native 2.0.2`（同時に動かさない）→ /check で確認。
**気になっていること**: 「2 段階認証にも対応しています／パスキー認証は不可能です」の行はオーナーが触れなかったので残している
**追記（OTA .20261207.3）**: Sentry 4B の調査で、起動失敗の cors 分類も iOS では acao が見えず誤りうると分かった → 診断で画面の fetch で /api/meta を取り直し web=ok|blocked|timeout で決める（f300076097）。
オーナーの了承で `2.0.3+ota.20261207.3`・`2.0.2+ota.20261207.3` を production に（/check で 4 ビルドとも新版、ソースマップ送信済み）。
Sentry の整理（4B アーカイブ・49 を 4A へ統合してアーカイブ・48 を --in 2.0.3+ota.20261207.1 で解決・47 アーカイブ）と、本家への Issue の下書き（MkPullToRefresh・MkCondensedLine）はオーナーの判断待ち。

##### 2026-12-07 — gamelore の利用者の「通知の購読登録に失敗（400 ACCESS_DENIED）が毎回出る」
**やったこと**: 原因は、ストア 2.0.2 の同梱シェルが 400 + ACCESS_DENIED を「登録できないアカウント」と判定できないこと（判定の修正 d04d8fed87 は 2.0.2 のビルド後）。
2.0.3 への更新で出なくなったと、オーナーが確かめた。通知アイコン（○）の試作は scratchpad/notif-icon/ にあり、採用するかはオーナーの判断待ち。
**次の自分へ**: OTA を取り込めずに同梱のまま動く端末への対策（取得済みの版を next() にする・otaFailed に期限・OTA のパンくず・updater の observability）は 2.0.4 の候補。オーナーに説明した。
**気になっていること**: 同梱 2.0.2 のまま動く端末には、ストアの更新のお知らせも届かない

##### 2026-12-07 21:40 — 2.0.4 の同梱を 3 本に絞る（51e5fc93a2）・投稿フォームのはみ出しの依頼
**やったこと**: repositoryUrl による判定（taiyme・resonite.love、76b2cef8e4）を OTA .20261207.4 で配信。2.0.4 からストアのビルドは
`npm run sync:store`（script/bundled-variants.json: 2026.11.1・io・mistems、www 984MB → 182MB）。fastlane の ios beta も sync:store。
iOS シミュレータで同梱に無い 2026.10.1 を OTA から取って開くことを確認。2.0.4 のストア文面の案はオーナーに提示済み（確定待ち）。
脇のセッションから依頼（オーナー了承済み）: 投稿フォームの「ノート」ボタンが 390pt 幅で切れる（fork 592f617bdc の
MkStandaloneServerIcon が .headerLeft の幅を増やした）→ アバターのバッジとして重ねる案 2 をサブエージェントで実装中。
**次の自分へ**: サブエージェントの報告を確かめる（avatarDecorations との重なり・390pt の撮影・全 variant の統合し直しと rerere）。
OTA はオーナーの了承後。2.0.4 に OTA を取り込めない件の対策と Android の通知アイコンを入れるかはオーナーの回答待ち。
**気になっていること**: www は今 store の 3 本だけで組まれている（サブエージェントが build:shell で全 variant に戻す）

##### 2026-12-07 23:50 — 投稿フォームのサーバーアイコン: バッジ（bd81e40be3）→ オーナー判断で C 案に作り直し中
**やったこと**: サブエージェントが 14px のバッジ案（fork bd81e40be3）を 30 本に cherry-pick・ビルド・force push・build:shell 済み（手で解いたのは io・tempura・nijimiss・haibala・signalsky、rerere 記録済み。装飾が出るのは io・nijimiss・signalsky）。
オーナーが「大きさは前のまま、アバターの裏」を希望 → Playwright で 3 案（右下・真横・左上）を CSS だけで試し、**C 案（24px・アバターの裏・left -8px top -4px）**に決定。
CHANGELOG に OTA .20261207.5 の行（5fd…ではなく直前のコミット）を追加済み。
**次の自分へ**: C 案のサブエージェント（fork に新コミット → 30 本 cherry-pick → ビルド → push → build:shell → 装飾あり・なしの 390 撮影）の報告を確かめる。
OTA（--native 2.0.3 / 2.0.2、版 .20261207.5）はオーナーの了承後。2.0.4 の範囲（OTA 取り込み対策・通知アイコン）はオーナー未回答。
**気になっていること**: dev-server（4780）を起動したまま（サブエージェントが止める予定）

##### 2026-12-08 00:40 — サーバーアイコンの見た目の調整（Playwright の CSS 書き換えで試作、ビルドはしない）
**やったこと**: C 案（e3df954676、30 本ビルド・push・build:shell 済み、OTA 未配信）を実サーバー 8 つのアイコンで撮ると、透明地のアイコン（io・nijimiss など）が見分けにくい。
左上・真左・「アイコンを並べてアバターを重ねる」を試し、オーナーは「どれも美しくない、元（592f617bdc の並び）が一番マシ」。
報告の再現: はみ出しの原因は本家の「下書きと予約投稿」ボタン（☰。io・kakurega・shrimpia・signalsky だけに出る）。shrimpia は左側の余裕 21px、元の並び（+30px）で 9px はみ出す。
いまオーナーの指示で「中心線を合わせて 8px 重ねる」（+16px）を shrimpia で試作中。dev1 の pushtest01 の台帳は動作バージョン shrimpia を手動指定中（戻す）。
**次の自分へ**: 見た目が決まったら fork に新コミット → 30 本 cherry-pick → ビルド → push → build:shell → OTA（オーナー了承後）。撮影の素材は .playwright-mcp/（real-*、repro-*）。
**気になっていること**: dev-server（4780）起動中。CHANGELOG の .20261207.5 の文言は最終の見た目に合わせて直す

##### 2026-12-08 01:00 — 2.0.4 の範囲が決まった（オーナー）
**決定**: 入れる = OTA の取得失敗の対策（取得済みの版を next() にする・otaFailed に期限・OTA のパンくず・updater の observability）、
同梱 variant を 3 本に絞って必要なものだけ取得（51e5fc93a2 で実装済み）。入れない = Android の通知アイコン。
**OTA の配り待ち**: 投稿フォームのサーバーアイコン（fork 06aeb5ec87、30 本への反映をサブエージェントが実行中）だけ。シェルの実行時コードの変更はなし。
**次の自分へ**: 反映の報告 → OTA の了承 → 配信。並行して OTA 取得失敗の対策の実装（ストア経由なので 2.0.4 の同梱シェルに入れる）。feat/share-timeline を 2.0.4 に入れるかはオーナーに確認。

##### 2026-12-08 01:20 — 2.0.4 に feat/share-timeline も入れる・サーバーアイコンの OTA は保留
**決定（オーナー）**: feat/share-timeline（e3ef4968f2、共有をタイムラインの上の投稿ダイアログで開く）を 2.0.4 に入れる。
投稿フォームのサーバーアイコンの OTA は軽微なのでまだ出さない。明日 Sentry を見て修正が多ければ一緒に出す。
**次の自分へ**: share-timeline はシェルの新機能（ストア経由）なので、2.0.2/2.0.3 向け OTA を 2.0 から出す間は 2.0 に混ぜない。
2.0.4 の作業（share-timeline のマージ・OTA 取得失敗の対策）は release/2.0.4 ブランチで進め、2.0 は OTA の修正用に保つ案をオーナーに出した。

##### 2026-12-08 01:50 — release/2.0.4 の worktree と OTA 取得失敗の対策
**やったこと**: worktree `../missRirica-client-wt-2.0.4`（ブランチ release/2.0.4）を作り、feat/share-timeline をマージ（8ef105fff8。launcher.js の installEmbedRewrite との衝突は両方残し）。
OTA 取得失敗の対策をサブエージェントが実装（afda8755ff シェル: 取得済みの版の拾い直し・otaFailed の期限 24h/3d/7d/打ち切り・Sentry の kind:ota、3402fa7b29 updater の Workers Logs。未デプロイ）。
レビュー（Critical/High なし）の M1（15 分超の取得中バンドルを片付けが消す）・L1〜L5 を同じサブエージェントが修正中。
2.0 側ではサーバーアイコン 8px 重ね（fork 06aeb5ec87）の 30 本反映を別のサブエージェントが実行中。OTA は保留（明日 Sentry を見て判断）。
**次の自分へ**: 修正の報告を確かめる → 実機（iOS シミュレータ・Android エミュレータ）で拾い直しを確認 → updater のデプロイはオーナー了承後。
2.0.4 のリリース手順は CLAUDE.repo.md「同梱を絞る」（--native 2.0.4 の OTA を先に production、hold、公開直前に unhold）。release/2.0.4 は 2.0 にマージしてから組む。
**気になっていること**: worktree の node_modules・updater/node_modules は共有チェックアウトへのシンボリックリンク（コミットしない）

##### 2026-12-08 02:30 — サーバーアイコン 8px 重ねの反映が完了・OTA 取得失敗の対策のレビュー修正も完了
**やったこと**: fork 06aeb5ec87（stacked: アバターの左にサーバーアイコン、中心線をそろえて 8px 重ね）を 30 本に cherry-pick・ビルド・force push、
build:shell（30 variant）まで。手で解いたのは io・signalsky・tempura・nijimiss（rerere 記録済み）。390 幅で shrimpia・io・mistems の送信ボタンの右端 366 ≤ フォーム 374、
nijimiss はボタンが 50px 固定のため × との間が 3px。撮影は .playwright-mcp/stack-*-390-full-top-x3.png。dev1 の台帳は自動に戻し、dev-server は停止済み。
release/2.0.4 は 063bc57926（レビューの M1・L1〜L5）と 76d1ce4d8e（knowhow）まで。test 258・lint・updater 49 件 OK。
**次の自分へ**: OTA .20261207.5 は保留（明日 Sentry を見て、修正が多ければ一緒に出す）。updater の Workers Logs のデプロイはオーナーの了承待ち。
OTA 取得失敗の対策は実機（シミュレータ・エミュレータ）で未確認: 取得中のリロードで `[ota] next {"how":"adopt"}`、Android の容量不足で kind:ota のイベント。
**気になっていること**: なし

##### 2026-12-08 11:30 — Sentry 15 件の整理・にじみすの variant を 2026.7.0 で作り直し（8fa9dd49db）
**やったこと**: 監視セッション経由の Sentry 報告をサブエージェントで調査（生データ scratchpad/sentry-1208/）。オーナー「進めて」で、解決 4Q・4W・M・19（M・19 は --in 2.0.3+ota.20261207.4）、
アーカイブ 4T・4P・4N・42・4S・4M、3N は --until auto。4V・4K・27 はそのまま。にじみす（2026.7.0-nijimiss.1、ベース 3c4e5da419）で variant を作り直し、
fork の ririca-main-nijimiss d86972d239・base-nijimiss を push。新ベースは io の host を取り込んでいてメール登録必須のバナーが出るため、io の a4690fd0c1 を積んだ（build-all-flavors.sh の注記に追加）。
legacy-frontend-loader は新しい版では何もしない（版の形で自動判定）。ソースマップも出た。www は 30 variant で組み直し済み、test 231・lint OK。
**次の自分へ**: OTA .20261207.5（サーバーアイコン＋にじみす）はオーナー判断待ち。配ったら 4R を --in で解決し、ソースマップを送る。
未回答の提案: misskey.cloud 用の本家 2025.12.2 variant（22）、通信失敗のフィルタ 2 つ、CherryPick の扱い。
**気になっていること**: にじみすの /notes/<id>.json はネイティブ通信の経路に乗るはずだが、アプリ上では未確認

##### 2026-12-08 — OTA 2.0.2+ota.20261208.1 / 2.0.3+ota.20261208.1 を production に
**やったこと**: 本家 2025.12.2 の variant（c4ba8f1e02、misskey.cloud 向け）、Sentry に送らない条件 2 つ（55d2393188: 起動直後で API が未成功の間の通信の失敗・MiAuth/手入力の /api/admin/ の PERMISSION_DENIED）、
絵文字の一覧の GET が通信の失敗か 405 なら POST で取り直す（2651edbfa9・23e1a3895a。yodangang.express は nginx が GET /api/emojis を作り置きのファイルで返し ACAO が付かず起動できなかった）。
オーナー「ota配布しよ」で、サーバーアイコン・にじみす 2026.7.0 と合わせて配信。2.0.3 は 34,244 件・341.8MB（fork の変更で全 variant のハッシュが変わったため）、2.0.2 は 3 件。
/check: iOS 24・Android 20004 → 2.0.2+ota.20261208.1、iOS 28 → 2.0.3+ota.20261208.1、variant 31・signedRules prod-2026-12。ソースマップは両 release に 31 本。
**次の自分へ**: 版のイベントが届いたら 4R・4P・4N を `--in missririca@2.0.3+ota.20261208.1` で解決（4P・4N は今は永久アーカイブ）。
未回答: 起動直後の判定に時間の上限を付けるか、管理用 API の権限不足の案内文（ログインし直しても管理の権限は付かない）の見直し。2.0 は未 push。
**気になっていること**: 絵文字の 405 の経路は実サーバーで未確認

##### 2026-12-09 — 最適化の余地の調査（読むだけ、変更なし）
**やったこと**: シェルの実行時・ビルドと配布物のサイズ・Workers 3 本をサブエージェント 3 本で調べ、主な指摘をコードで確かめた。計測のスクリプトは scratchpad/opt/。
**今の見立て**: 安くて効くのは sf2（31MB）をストア版から外す、Sentry の二重初期化、detectVariant の並行化、store-update.js の二重評価、relay の並行化。大きいのは fork のチャンク名の連鎖（OTA の差分が全ファイルになる）と updater の /files・/check。
**次の自分へ**: オーナーがどれを実装するか選ぶのを待つ。scripts/ を外す案は boot.js の読み方をまだ自分で確かめていない。
**気になっていること**: ios/App/build が 16GB、frontends.bak が 3.4GB（片付けはオーナー判断）
**追記（計画書）**: オーナー「計画書に起こして」。同じ日に別のセッションが Plan 0020（非 Misskey コード全体の最適化、実装中）を起こしていて、指摘の大半はそちらに入っていた。重なる分は書かず、残り（fork のチャンク名の連鎖・言語ごとの配信・fluent の後取り・variant のビルドの短縮）だけを Plan 0022 にした。Plan 0020 のファイルは別のセッションが編集中なので、0022 への相互リンクは足していない。

##### 2026-12-09 — release/2.0.4 をシミュレータで確認・Antigravity の 6 コミットをレビュー
**やったこと**: オーナー「シミュレータこっちで起動して確認したげて」。worktree ../missRirica-client-wt-2.0.4 を Debug で組み、iPhone 17 Pro で確認した（GoogleService-Info.plist と frontends/ は本体から複製。どちらもコミットしない）。
同梱 3 本のシェルから、同梱に無い 2026.10.1 を本番 OTA で取って開く・キャッシュの掃除のあともログインが残る・missririca://share が /share に届く、を確かめた。
実験: OTA の版の entry チャンクを同じ名前のまま書き換えると、アプリを起動し直せば新しい中身が読まれる（NetworkCache に capacitor:// は 0 件）が、同じプロセスの中での読み直しでは古い中身が使われる（WebContent のメモリキャッシュ）。
→ fork 56fff6a193（FRONTEND_STABLE_CHUNKS、同じ URL で中身が変わる）は iOS で実害がありうる。8a66e79 の MemoryCache の掃除で消えるかは未確認。結果とレビュー（Medium: CDN の事前確認なし・ensureBootLang が lang を書き換える・取得の合計時間の上限なし ほか）を antigravity-send で送った。
**次の自分へ**: Antigravity の返事待ち。56fff6a193 の push と STABLE_CHUNKS での OTA は、同じプロセスでの版の切り替えで印が消えることを確かめてから。シミュレータのアプリは serverBasePath を消して試した状態（バックアップ scratchpad/prefs-backup.plist）。
**気になっていること**: Android（WebViewLocalServer の no-cache）のメモリキャッシュは未実験

##### 2026-12-10 — OTA 2.0.2+ota.20261210.1 / 2.0.3+ota.20261210.1 を production に（Antigravity 経由のオーナー指示）
**やったこと**: Plan 0020 のシェルの作り直し（esbuild でのまとめ・launcher.js の分割・Riricaメニューの軽量化・サーバー候補の更新）とカスタムドメイン ririca.riinswork.space への切り替えを配信。
2.0.3 はまず beta に出し、シミュレータ（Debug ビルド 1 を一時的に beta へ）で新しい版を取り込み、タイムライン・Riricaメニュー・システムメッセージを確認してから promote。2.0.2 は --promote --sentry。
新しく上げたファイルは 9 件・0.4MB（variant は変わらず、シェルだけ）。/check は新ドメインと workers.dev の両方で、iOS 24・26・28、Android 20004・20006 が新版・variant 31・signedRules prod-2026-12。
Sentry のソースマップ: 2.0.2 は 2025.12.2・2026.11.1 が Checksum mismatch で落ちたので並列 1 で上げ直した。2.0.3 は .ota/sourcemaps から上げた。CHANGELOG に 2026-12-10 の節（未コミット）。
**次の自分へ**: Sentry で新しい版のイベントが届くか、通知の登録（relay の新ドメイン）と YouTube の埋め込みで失敗が出ないかを見る。
**気になっていること**: Android の実機・エミュレータではこの版を確かめていない

##### 2026-12-10 — 2.0.4 のストアのリリース作業（オーナー「ストア掲載作業すすめて／コミットもしていいよ」）
**やったこと**: worktree ../missRirica-client-wt-2.0.4（release/2.0.4）に 2.0 をマージ（93aa4eb6c2。テストの間で bundleInfo のキャッシュが残る 2 件は resetInfoCachesForTest で直した）、
版を 2.0.4 / Android 20007 に（c09eb2251d）。OTA `2.0.4+ota.20261210.1`（31 variant、新しいファイル 5 件）を production に、ソースマップも送信。
シミュレータで 2.0.3 の上に 2.0.4（同梱 3 本）を入れ、OTA の取り込み・ログイン維持・共有がタイムラインの上で開くことを確認。
App Store に 2.0.4 の版（手動リリース、2.0.3 から文面をコピー、新機能は store/listing の ja/en）を作成。TestFlight ビルド 29 と Android の AAB/APK（20007）を組み立て中。
**追記**: TestFlight 29 アップロード済み。Android のリリース版（R8）をエミュレータで確認中に、updater の consumer-rules.pro が addDocumentStartJavaScript の戻り値を void と書いていて当たらず、
notifyAppReady の世代の印が無効になっていると判明 → アプリの proguard-rules.pro に正しい keep を足した（b3af0f7a31、2.0.3 から続いていた見込み）。Capgo への報告の候補。
Play 製品版 20007 (2.0.4) をリリースノート付きで未公開として保存（7 分割アップロード、SHA 一致）。管理対象の公開はオフのまま。
**追記（審査へ送信）**: オーナー「送信して」。OTA の hold（ios:29・android:20007）を先に入れ、/check で 29・20007 は hold、ほかの 2.0.4 は 2.0.4+ota.20261210.1 を確認。
Play: 管理対象の公開をオンにし、製品版 20007 (2.0.4) 完全公開を審査に送信（クイック チェック後に自動で審査へ。承認されても自動では公開されない）。
App Store: ビルド 29 を 2.0.4 に紐付け、validate（blocking 0）→ asc review submit（submission 26299a29…、WAITING_FOR_REVIEW。手動リリース）。
**次の自分へ**: 両ストアの承認後、公開の直前に hold を外す（`config --remote --unhold ios:29`・`--unhold android:20007`、1 回に 1 つ）→ App Store は `asc versions release`、Play は公開の概要で公開。
完全公開になったら `config --remote --store ios:2.0.4`・`android:2.0.4`。release/2.0.4 を 2.0 へマージ（未 push）。updater のログの変更のデプロイ、Capgo への keep ルールの報告は未着手。
worktree の fastlane/.env・.bundle・vendor（シンボリックリンク）・android/key.properties は git 管理外のコピー。
**気になっていること**: updater のログの変更（release/2.0.4 側）は未デプロイ

##### 2026-12-10 — Sentry 5F・5E・5D の調査（読むだけ、監視セッション経由）
**やったこと**: 現状確認（2.0 は a5a52698f9、OTA は全ストア版に +ota.20261210.1、2.0.4 は両ストア審査中で hold）のあと、サブエージェントで調査（生データ scratchpad/sentry-1210/）。
3 件とも Plan 0020 とは無関係。5F は io の画面の reject(null)（idb-keyval の tx.error が null、4N と同系統、variant ごとに fingerprint が割れる）、
5E は fork「もげすきー」（msky.crawling-with-love.com、2026.10.0-mogestudio-v1.0.6、digitalsp/misskey-for-moge、TestFlight 29 の同梱 2.0.4 から）、
5D は本家 theme.ts の startViewTransition が画面消灯で止められた InvalidStateError（本家 issue #16562、実害なし）。
**次の自分へ**: オーナーの判断待ち: 5F を 4N に統合してアーカイブ＋null/undefined の fingerprint から variant を外す、mogestudio の variant を足す、5D 系を端末側で落とすフィルタ（noise-filter.js）＋アーカイブ。
**気になっていること**: hold 中の TestFlight 29 からは、同梱に無いサーバーの版の不一致が審査が終わるまで来る

##### 2026-12-10 — 2.0.4 が Google Play で公開・Android の hold を外す・5F/5E/5D の対応に着手
**やったこと**: オーナー「ストアに 2.0.4 が公開されたと思う」。確認: Play のページは 2.0.4、App Store は承認済みの PENDING_DEVELOPER_RELEASE（手動リリース待ち、公開中は 2.0.3）。
`config --remote --unhold android:20007` と `--store android:2.0.4`。/check: Android 20007 → 2.0.4+ota.20261210.1、iOS 29 → hold、Android 2.0.3 の端末に store 2.0.4 のお知らせ。
オーナー「5F〜5D まで提案で対応進めていいよ」: Sentry で 5F を 4N に統合してアーカイブ、5D をアーカイブ。サブエージェント 2 本: mogestudio の variant（5E）、
シェルの 2 つ（null/undefined の fingerprint から variant を外す・ビュー遷移の InvalidStateError を送らない）。
**次の自分へ**: App Store 2.0.4 の公開（`asc versions release`）はオーナーの指示待ち。公開の直前に `--unhold ios:29`、完全公開後に `--store ios:2.0.4`。
シェルの修正は 2.0 にコミットされる。2.0.4 の端末向け OTA は release/2.0.4 のシェルから出すこと（2.0 にはまだ share-timeline などが入っていない）→ release/2.0.4 を 2.0 にマージする段取りをオーナーと決める。
**気になっていること**: なし

##### 2026-12-10 — 2.0.4 の Android で言語データ・variant の取得が途中で打ち切られる（利用者のノート 2 件）
**やったこと**: misskey.systems のノート（aukl5nto64・auklvv7yfe、Pixel 10a・4G）と Sentry MISSRIRICA-5G（[OTA] 取得失敗 other、4 件、全部 Android 2.0.4、生データ scratchpad/sentry-ota/）を調べた。CDN の全 8,116 ファイルは HEAD 200。
原因は 3 つと見立てた: (1) プラグインの進み具合はファイル数の割合で 10〜70% に丸められ、最後の 3 割のファイルのあいだ 70% のまま止まる（Android DownloadService.calcTotalPercent・iOS も同じ）→ variant の取得の「15 秒進まなければ打ち切り」が 70% で発火（ノートの「70% で放棄してコンパチブルに」）。
(2) 言語データの取得は全体で 30 秒の上限（準備＋取得）で、言語を足すと同じ版名の版を丸ごと取り直す（mistems＋ja-KS で 8,634 件・55MB）→ 4G では足りない。
(3) Android の delete() は同じ版名の取得を全部取り消す（CapgoUpdater.deleteBundle → cancelVersionDownloadAndAwait(versionName)）。言語・variant の追加は同じ版名で取り直すので、前面復帰の checkForUpdate → cleanupBundles が古い同名の版（error など）を消すと進行中の取得が「Failed to download from …/manifest」で落ちる（5G の 3 件は裏→前面の直後に失敗）。
**次の自分へ**: オーナーの了承後に release/2.0.4 で直す（打ち切りを「70% 以降は待つ・手元の版で開くボタン」に、言語も同じ進み具合の判定に、取得中は同じ版名の版を消さない）→ 2.0 にも → `--native 2.0.4` の OTA。
**気になっていること**: 直したシェルも OTA で届くので、取得が落ち続ける端末には届きにくい（裏での取得は打ち切られないので、前面に戻さなければ届く見込み）

##### 2026-12-10 — ブランチの組み替えと、OTA の取得が止まる不具合の修正（OTA 2.0.4+ota.20261210.2 / 2.0.3+ota.20261210.2）
**やったこと**: オーナー方針で `ota/2.0.2-2.0.3`（2.0.3 のシェル、worktree ../missRirica-client-wt-2.0.4、frontends は本体へのリンク）を切り、2.0 に release/2.0.4 をマージして 2.0.4 の本線に（edf329fa60、CLAUDE.repo.md d7b3c64459）。
修正（サブエージェント）: 2.0 7005ceca0f（取得中は何も消さない・同じ版名を消さない、足りない画面・言語は待たせず本家などで先に起動して裏でダウンロード、進み具合は消えないシステムメッセージ、文言は「版」「手元」を使わない）、
6248914ca1（patch-package で Android の進み具合を 10〜70 に線形に。ネイティブ 2.0.5 から。iOS は元から線形）、ota 側 b8c26f4ec1（片付けのガードだけ）。テスト 309 / 261。
オーナーの指示で 2.0.4・2.0.3 向けに production 配信。/check: iOS 28・Android 20006 → 2.0.3+ota.20261210.2、Android 20007 → 2.0.4+ota.20261210.2、iOS 29 は hold、2.0.2 は .20261210.1 のまま。
**次の自分へ**: 実機（Android 2.0.4）で、裏に回して戻してもダウンロードが続くか・「今すぐ切り替える」・7 割以上済みの表示を確かめる。Sentry 5G が止まるかを見る。2.0.2 向けに出すかはオーナー判断。Capgo への提案の下書き docs/upstream/capgo-progress-scale.md。
**気になっていること**: node_modules を worktree と共有しているので、worktree で sync すると本体の iOS のビルドが壊れる（本体で npm run sync し直す）。push は未実施（2.0・ota/2.0.2-2.0.3）

##### 2026-12-12 — Sentry 5W・5Y・5X・7 の調査（読むだけ、監視セッション経由）
**やったこと**: 現状確認（2.0・ota ブランチとも 12-10 のまま未 push、OTA は 2.0.4/2.0.3 が .20261210.2、App Store は 2.0.3 公開中で 2.0.4 は手動リリース待ち）のあと、サブエージェントで調査（生データ scratchpad/sentry-1212/）。
4 件とも 12-10 の変更とは無関係。5W は iOS 27.2.1 の WebView の入力欄の連続タップでキーボードの待ち（UIKeyboardTaskQueue）による App Hang。5Y は 1 台で裏表の行き来のあと launcher.js のソースが \0 に化けた SyntaxError（WebKit 側の見立て、シェルの機能が止まる）。
5X・7 は同梱 2.0.3（ビルド 28）の端末で misskey.io の DNS 失敗。通信失敗を送らない直しの前のシェルなので送られた。この端末は 12-08 から OTA を取り込めていない。
**次の自分へ**: オーナー判断待ち: 5W・5X・7 をアーカイブ（--until auto）、5Y は観察（再発したら sentry.js 側で 1 回だけ再読み込みの案）、App Store 2.0.4 の公開。
**気になっていること**: 同梱のまま OTA を取り込めない iOS 端末がいる（2.0.4 の対策で減る見込み）

##### 2026-12-13 — 版の不一致 4 件（Sentry 60〜63）に variant で対応・5Z の提案
**やったこと**: 60 は本家 2026.12.0（4 サーバー）、61 は misskey.vip の tempura 2.0.30、62・63 は misskey.io の io.3s→io.3t。サブエージェントで 2026.12.0 を追加・io（io/main df564303f0 = mhq.3u）と tempura（2.0.30）を作り直し、fork へ push（2.0 2d53e34e49・ota 6334df31de）。
build-shell が本家の最新を自動で既定にするため、`script/bundled-variants.json` に `"default": "2026.11.1"` を足して固定（全端末が 2026.12.0 を取りに行かないように）。チェンジログ（2.0 b815af93a7・ota a64c69a83c）。生データ scratchpad/sentry-1213/。
5Z（iOS の「Skipping view transition because viewport size changed」）は 5D のフィルタの文言違い。フィルタに足す提案のみ（未実施）。
**次の自分へ**: オーナーの了承後に OTA（2.0 から --native 2.0.4、worktree から --native 2.0.3）。配信後に 60・61・62・63 を --in で解決（io は mhq.3u でサーバーの 3t と一つずれるので 63 は 3u に上がるまで続く）。既定を 2026.12.0 に上げるのは次のストア版で（意見）。未回答: 5W・5X・7 のアーカイブ、5Z のフィルタ、App Store 2.0.4 の公開、2.0.2 向け OTA、push。
**気になっていること**: misskey/ は ririca-main-2026.12.0 をチェックアウト中

##### 2026-12-13 — OTA 2.0.4+ota.20261213.1 / 2.0.3+ota.20261213.1（2026.12.0・io mhq.3u・tempura 2.0.30・5Z のフィルタ）
**やったこと**: オーナー「フィルタ追加、アーカイブ ok、ota 出して」。5W・5X・7 を --until auto でアーカイブ、5Z のフィルタ（2.0 7ae778782c・ota 294f76c710）と 5Z のアーカイブ。両ブランチから production に配信。
/check: iOS 28・Android 20006 → 2.0.3+ota.20261213.1、Android 20007 → 2.0.4+ota.20261213.1（33 variant・default 2026.11.1・io mhq.3u）、iOS 29 は hold、2.0.2 は .20261210.1 のまま。
**次の自分へ**: 版のイベントが届いたら 60・61・62 を `--in missririca@2.0.3+ota.20261213.1`（または 2.0.4 側）で解決。63 は misskey.io が 3u に上がるまで続く見込み。未回答: App Store 2.0.4 の公開、2.0.2 向け OTA、push。
**気になっていること**: なし

##### 2026-12-14 — 版の不一致 64・65・67（io.3u・azkey・io.3v）と io の版の付け方の調査
**やったこと**: オーナー「版の不一致は対応して ota で配る」。60〜64 は前回の OTA で直ったので解決。io を mhq.3v で作り直し（bf4ec39ec0 にメール未設定バナーの手直しを積む）、azkey（azuki774/azkey、タグ 2026.12.0-azk.1、規則 `-azk\.\d`）を追加（2.0 eb233f250c・ota 502d168eb2）。34 variant、default 2026.11.1。
io の版は `2026.7.0-io.3X` の 1 本だけで、デプロイごとに進む。io.3a〜3v の 22 回のうち 7 回（3b・3h・3i・3j・3k・3m・3u）は画面に関わる変更なし（misskey-js/package.json の版だけ）。3v は管理画面のロール設定の 1 項目だけ。
**次の自分へ**: OTA（.20261214.1）を両ブランチから配信 → 65・67 を解決。オーナーに「画面に変更の無い io の版を一覧に足して報告しない」仕組みを提案中（未回答）。
**気になっていること**: misskey/ は ririca-main-azkey をチェックアウト中

##### 2026-12-14 — OTA 2.0.4+ota.20261214.1 / 2.0.3+ota.20261214.1（io mhq.3v・azkey）
**やったこと**: 両ブランチから production に配信（34 variant、default 2026.11.1）。/check で 2.0.3（28・20006）と Android 20007 を確認、iOS 29 は hold。65・67 を解決。
io の版の扱いはオーナー判断で「都度作る」（画面に変更の無い版を一覧にする案は、端末で判定できずシステムメッセージも消せないので不採用）。CLAUDE.repo.md に追記。
**次の自分へ**: 未回答のまま: App Store 2.0.4 の公開、2.0.2 向け OTA、push（2.0・ota/2.0.2-2.0.3）。
**気になっていること**: なし

##### 2026-12-15 — App Store 2.0.4 を公開し、更新サーバーに iOS 2.0.4 を登録
**やったこと**: オーナーの指示で 3 手順。`config --remote --unhold ios:29`（/check で 29 → 2.0.4+ota.20261214.1）→ `asc versions release`（段階的リリースなし。READY_FOR_DISTRIBUTION）→
App Store の公開ページ（jp・us）が 2.0.4 になったのを確かめて `config --remote --store ios:2.0.4`。/check で iOS 2.0.3・Android 2.0.3 の端末に store 2.0.4 のお知らせ、hold は無し。
**次の自分へ**: 2.0.4 は両ストアで完全公開。2.0.2 向け OTA はオーナー未回答のまま。
**気になっていること**: なし

##### 2026-12-15 — 6A（空ファイルで OTA の取得が integrity 失敗）・68（kakurega 2026.12.0）・67、OTA .20261215.1
**やったこと**: 6A は iOS 2.0.4（ビルド 29）が 2025.12.2 を取りに行き「Decoding the zip failed with this key」。原因は 2025.12.2・haibala・signalsky の空の CSS（tn0RQdqM.css）で、
プラグインは復号結果が空だと失敗にする（iOS decryptPreparedFile・Android CryptoCipher とも）。ota-publish で空ファイルを改行 1 文字にして配る（2.0 80a82f07fb・ota 8c027342a8）。
kakurega を dev-kakurega 5201a96cba（2026.12.0-kakurega.1.45.1）で作り直し（サブエージェント、テスト 987f9a70dd・e83f94497b）。67 は 12/14 の OTA で対応済み（最近の報告は古いシェルの端末）。
OTA 2.0.4+ota.20261215.1・2.0.3+ota.20261215.1 を production に（34 variant、default 2026.11.1）。/check で 4 ビルドとも新版。6A・67・68 を解決。
**次の自分へ**: 空ファイルの扱いは Capgo への報告の候補（復号結果が空のファイルを失敗にする）。mashiro のリモートの fetch がタグ 13.5.3 の衝突で失敗する（作り直しのときに直す）。2.0.2 向け OTA はオーナー未回答のまま。
**気になっていること**: 改行 1 文字にした空ファイルを実機で取り込めたかは、6A が再発しないことで確かめる

##### 2026-12-15 — MISTEMS.126 の画面と OTA .20261215.2
**やったこと**: オーナー「MISTEMS のバージョンが上がったから対応して OTA 配って」。misskey.systems は 2026.12.0-MISTEMS.126（mistems-main 8a8d14573c）。統合で MkCustomEmoji.vue（MISTEMS の isLocalObjectUrl と Ririca の instanceUrl の import が同じ行）が止まり、両方残して rerere に記録 → やり直しで自動解決。
notifications.vue は resolve-flavor.py で解け、旧統合ブランチと同じ形。fork の ririca-main-mistems・base-mistems を push。visitor で misskey.systems が MISTEMS.126 で開くのを確認（.playwright-mcp/variant-mistems126-visitor.png）。
OTA 2.0.4+ota.20261215.2・2.0.3+ota.20261215.2 を production に（34 variant、default 2026.11.1）。/check で 4 ビルドとも新版。
**次の自分へ**: mistems はストアの同梱 3 本の 1 つ（審査用アカウント）。同梱の mistems は 2.0.4 のストア版のまま古いので、次のストア版で新しくなる。2.0.2 向け OTA はオーナー未回答のまま。
**気になっていること**: build-frontend-flavor.sh はコンフリクトで止まると対話の入力待ちになる（background では即終了）。rerere に記録してやり直すのが速い

##### 2026-12-16 — Sentry チェック・io のデッキが重い報告の調査・OTA .20261216.1（MISTEMS.127・sushi・nala）
**やったこと**: オーナー「Sentry Check／misskey.io/notes/aus7ko7fx1pv4t58 も」。サブエージェント 3 本。variant: mistems を MISTEMS.127 で作り直し、sushi（mendakon/sushiski、`+sushi.1.1.2`）・nala（t1nyb0x/misskey、`-nala.1`）を追加、
版の読み取り（normalizeServerVersion は + の後ろが 16 進のときだけ外す・variantBaseVersion は -ririca.N だけ外す）を直した（2.0 02b9862e54・ota 7423626da8）。OTA 2.0.4+ota.20261216.1・2.0.3+ota.20261216.1（36 variant）。6D・6F・5R・6G を解決。
デッキの件（iPhone 16 Pro Max・2.0.4・io のデッキが重く TL・文字入力が固まる）: io の TL は minimize で購読し、ノート 1 件ごとに /notes/<id>.json を取る。シェルはこれを CapacitorHttp で 1 件ずつネイティブ往復（launcher.js nativeGetJson、fbbba53368）。カラム×流量で往復が増え、iOS の UI・WebContent のメインスレッドを詰まらせる見立て（実機未計測）。
案 A: fork の io で standalone のとき minimize を送らない。案 B: シェルの note-json に同じ id のまとめ・短いキャッシュ・同時数の上限（OTA で配れる）。
Sentry の残り（生データ scratchpad/sentry-1216/）: シェルの修正候補 = 45（tempura の独自権限 read:stats 等を MiAuth に・tempura の MisskeyApiError は Error のサブクラスで isMisskeyApiError に当たらない）、4E（routeShare の二重実行）、5G（other の失敗をすぐ取り直す・3 種類に分類）、5Q（/manifest の時間切れ 15 秒）。
2.0.5 候補 = 2K（画像の長押しの「写真に追加」で NSPhotoLibraryAddUsageDescription が無く TCC で落ちる）、DownloadService の例外に失敗ファイル。アーカイブ候補 = 5A・4F・56/6M・6N・6C・6E・44・67・6P・5P・6B・6J。
**次の自分へ**: オーナーの判断待ち: デッキの直し方（A か B）、シェルの修正（45・4E・5G・5Q）の OTA、アーカイブの一括、フィルタの提案 4 つ（6P の 5xx・tempura の API エラーの判定・裏での OTA の失敗・前面復帰時の null）、2.0.5 の Info.plist。
**気になっていること**: 同梱 missririca@2.0.4 にソースマップが当たっていない（6M）。CDN が cf-cache-status DYNAMIC でキャッシュされていない

##### 2026-12-16 — オーナーの一括指示（io は A・フィルタ・OTA で直せるもの・R2 直接取得の撤去・ソースマップ・iOS 2.0.5）作業中
**決定（オーナー）**: io のデッキの重さは案 A（standalone で minimize を送らない）。フィルタの提案 4 つは実施。ライブで直せるものは直す。R2 から直接取る導線（スキル・ドキュメント・ブランチ）は無くしたい。ソースマップも直す。終わったら 2.0.5 を出す（iOS のみでよい）。
**やったこと**: Info.plist に NSPhotoLibraryAdd/UsageDescription（2K、f1eb9e4129）。サブエージェント 4 本。io は完了: fork e77cf96c16（ブランチ ririca-io/no-minimize-standalone）を ririca-main-io に 458314702a として積む（メールバナー d0266eee02 も）。
MkStreamingNotesTimeline.vue の minimize 9 か所を standalone では undefined に。visitor の misskey.io で /notes/<id>.json が 25 秒 84 件 → 0 件。flavors.json の注記（2.0 6d540fdb13・ota 77fd5c106b）。build:shell 済み（36 variant）。
**次の自分へ**: 残り 3 本（シェルの修正＝フィルタ 1〜4・45・4E・5G・5Q／R2 の経路＝CDN のキャッシュと導線の撤去・ブランチは一覧だけ／ソースマップ＝2.0.4 同梱分と sync:store・fastlane の自動化）の報告を確かめる →
CHANGELOG → build:shell → OTA（2.0.4・2.0.3）→ 版を 2.0.5（package.json・MARKETING_VERSION 6 か所。Android は 2.0.4 のまま）→ `publish --native 2.0.5 --promote` を先に → fastlane ios beta → asc で 2.0.5 版（手動リリース）・ビルド紐付け・hold・submit。
**気になっていること**: iOS 実機のデッキでの効果は未確認

##### 2026-12-16 — 一括指示の完了: OTA .20261216.2・iOS 2.0.5（ビルド 30）を審査へ
**やったこと**: シェルの修正（2.0: a3536a3568 5xx・58f7ef030d tempura の API エラー・4dfb5ba297 裏の OTA 失敗・e1af22b815 切り替え時の null・da547d6a9b tempura の MiAuth 権限・17374e01d3 共有の二重実行・30b29d7d9c 取り直し・44897a92ef manifest 120 秒・19147796be レビュー対応。ota には 1・2・4・6）。
CDN: ririca-cdn に Cache Rule（/files/* を 1 年、4xx/5xx は no-store）、ota-publish は本番で CDN 以外を組めず配信前に cf-cache-status を確かめる（b7f952d97e・b9cbce9466）。workers.dev の /files は 12-08 以前の版のため残す。
ソースマップ: 2.0.4 の同梱 3 本を Sentry に上げ、sync:store* が sourcemaps:store を呼ぶ（be5d78da01）。io のマップを fork f7dab1e086（renderChunk を magic-string で）で細かく（154→6.6 B/seg、コードはバイト一致）。
OTA 2.0.4+ota.20261216.2・2.0.3+ota.20261216.2・2.0.5+ota.20261216.1（production）。版を 2.0.5 に（f9322d1aa9。Android は 2.0.4/20007 のまま）、TestFlight 30、hold ios:30、ASC 2.0.5（手動リリース・2.0.4 から文面コピー・whatsNew）、validate blocking 0、submit（8156f426…、WAITING_FOR_REVIEW）。
**次の自分へ**: 承認後、公開の直前に `config --remote --unhold ios:30` → `asc versions release` → App Store のページが 2.0.5 になったら `--store ios:2.0.5`。Android の次のビルドは package.json が 2.0.5 なので、Android も 2.0.5 にそろえるか決める。
古い経路を含むブランチ（spike/live-update 未マージ・feat/live-update・feat/share-timeline・release/2.0.4 はマージ済み）の削除はオーナー判断。Sentry のアーカイブ（5A・4F・56/6M・6N・6C・6E・44・67・6P・5P・6B・6J）は未実施。
**気になっていること**: rolldown 1.0〜1.1 の variant（2026.5.4・2026.6.0・2026.7.0・nijimiss）もマップが粗い。tempura の MiAuth は下見の前に押すと標準の権限だけ

##### 2026-12-16 — Sentry 14 件（監視セッション経由）・6S/6R の容量超過の救済
**やったこと**: 14 件のうち 12 件は今朝のチェックで対応済み（6D・6F・6G は解決、67 は OTA を取り込んでいない端末、6P・6B・6J は .20261216.2 で修正、6E・6C・6N・6M・6K はアーカイブ候補）。MISTEMS は .127 のまま。
新規の 6S・6R は同じ起動: iPhone 2.0.3+ota.20261216.2・yodangang.express（CherryPick 4.17.0、2026.12.0 の画面）で、裏での起動で IndexedDB が使えず idb-proxy.ts が localStorage（idbfallback::）に切り替え、絵文字の一覧 3.5MB で QuotaExceededError。
サブエージェントが救済を実装（2.0 7aace8fc97・ota 8780138406。src/shell/storage-full.js、idbfallback:: を消して 1 回だけ読み直す・救えたら送らない・原因 storage-full・退避プロファイルから idbfallback:: を外す）。テスト 341 / 288、lint OK、レビュー High 1 件は対応済み。
**次の自分へ**: オーナーの了承後に build:shell → OTA（2.0 から --native 2.0.4 と 2.0.5、worktree から --native 2.0.3）。2.0.5 は審査中で hold（ios:30）なので配っても審査の端末には届かない。
**気になっていること**: 実機で未確認。シェルの unhandledrejection が Sentry より先に動く前提で 6S の生のイベントを落としている
**追記（12-16 昼）**: 利用者の報告（misskey.systems/notes/aut2ebwih6、crafters.aosankaku.net は iconUrl なし）で、画面がアイコンの代わりに出す /favicon.ico がアプリのオリジンに行って出ていなかった → 画像の救済に /favicon.ico を足した（2.0 fe0a9e3f41・ota e2aa29ee2c）。救済画面のスクリーンショットは .playwright-mcp/rescue-closed.png・rescue-open.png（Web、entry チャンクを route で壊して出した）。OTA は 6S/6R の修正と一緒にオーナーの了承待ち
**追記（12-16 昼・2）**: オーナー「customEmoji だけ消せないか、全体を消さずに済むならそのほうがはるかに良い」→ 案 1（控えを書けなくても止めない）を採用。Storage.prototype.setItem を包み、localStorage の idbfallback:: の容量超過は古い値を消して投げずに戻る（2.0 0da41d5c5d・ota 7add12529f）。救済画面は起動中に容量超過を見たときだけ「絵文字の一覧などの一時的な保存データを消して開き直す」を主に、「すべて消す」を副に。スクリーンショット .playwright-mcp/rescue-storage-full.png。WebKit では未確認。OTA はオーナーの了承待ち
**追記（12-16 昼・3）**: オーナー「保存データ削除と出すと、フォークのデータを消せばいいのかと迷う。一時データは自動で消して開き直すまででよい」→ 容量超過向けの救済画面（主のボタン・案内）を外し、ふつうの救済画面に戻した（2.0 f45d7c28ab・ota 170f481da4）。控えを書けなくても止めない包みと、容量超過で控えを消して 1 回だけ読み直す自動の処理は残す。
localStorage の実測: 未ログインで 1 サーバーあたり約 1.4 万文字（instance・preferences・theme が大半）。退避はサーバーごと（アカウントごとではない）。上限は WebKit で約 5MB（UTF-16 のため約 250 万文字）。今回の 6S は絵文字の一覧の控え 1 本（約 350 万文字）だけで超えた
**追記（12-16 昼・4）**: オーナー「広げて OTA して」→ 包みを idbfallback:: の書き込みを常に捨てる形に広げた（2.0 a012abcf33・ota 90ecbe4f49。fork の idb-proxy.ts は直さない）。
OTA 2.0.4+ota.20261216.3・2.0.5+ota.20261216.2・2.0.3+ota.20261216.3 を production に（--sentry）。/check で 2.0.3（28・20006）・2.0.4（29・20007）が新版、2.0.5（30）は hold。
中身: 6S/6R（控えを書かない・自動の読み直し）、サーバーアイコンの /favicon.ico。次は 6S・6R が止まるか、パンくず「控えを localStorage に書こうとした」が出るかを Sentry で見る。WebKit では未確認
**追記（12-16 昼・5）**: 利用者の報告（mk.shrimpia.network/notes/aut43iwpny ほか。iOS の MissRirica で Misskey の効果音が鳴ると Spotify が止まる。Safari・Chrome では起きない）。
オーナー「1 で」→ シェルに src/shell/audio-session.js（navigator.audioSession.type をふだん ambient、音の出る video/audio の再生中だけ auto）。2.0 09945b69b8・ota eb59983697。
OTA 2.0.4+ota.20261216.4・2.0.5+ota.20261216.3・2.0.3+ota.20261216.4。WKWebView で効くかは実機で確かめる。効かなければネイティブで AVAudioSession を .ambient（2.0.6）
**追記（12-16 昼・6）**: オーナーの実機で「ノートの動画をライトボックスで再生したあとから音が奪われる」。WebKit は auto のとき、音を出して再生した要素が止まっても次の割り込みまで音の種類を「メディアの再生」のままにする（2022 年の Jer Noble の変更。Now Playing のため）ので、その導線で再現する見立て。
.20261216.4 の切り替え（止まったら ambient）で効くはずだが、ライトボックスを閉じて要素が外れたときの pause は document に届かず auto のまま残る穴があった → 要素そのものにも聞き手を付けた（2.0 79d566fa42・ota f4adc126c3）。OTA はオーナーの了承待ち
**追記（12-16 昼・7）**: オーナー「通知音は常にバックグラウンドの属性で鳴らしたい。閉じ方は頻繁で、一度起きると目立つ」→ AudioBufferSourceNode の start を包み、効果音の直前にページの video/audio を数え直して ambient/auto を決め直す（2.0 779813f760・ota 51bb401483）。79d566fa42/f4adc126c3（外れた要素の pause）と合わせて未配信。
MISTEMS の開発セッション（[misskey]登録用メールの拒否…、mistems-main）に症状・原因・直し方を SendMessage で共有（オーナーの依頼）。OTA はオーナーの了承待ち
**追記（12-16 昼・8）**: オーナー報告「iOS で写真を共有すると、アップロード 100% のあと投稿画面が開くが画像が付いていない」。原因は 2.0.4 の share-timeline: fork の standalone-share.ts が os.post を instant なしで開き、MkPostForm の書きかけ（localStorage drafts の note:<id>）の復元が initialFiles を空で上書きする。/share（instant）では起きないので 2.0.3 は影響なし。
シェルの迂回（書きかけがあれば /share へ移す、e655a780e5、src/shell/share-dialog.js）。恒久策は fork で os.post に instant: true（全 variant の作り直しが要る）。OTA はオーナーの了承待ち（動画の 2 修正と一緒に 2.0.4・2.0.5）。dev1 の pushtest01 に検証用 1px 画像が残っている
**追記（12-16 夕）**: Sentry チェック（オーナー「何か見つかれば一緒に出したい」）。6T（io.3w、56 回）→ io を io/main 3434775201（mhq.3w）で作り直し、手直し 3 本を積み直し（ririca-main-io 6019979b15、base-io 3434775201、2.0 b580450・ota c15b420）。build:shell 済み（io だけ更新）。
フィルタ案（オーナーの了承待ち）: 2G NOT_REACTED を ALREADY_* と同じ扱いに、6W ap/show の REQUEST_FAILED。6Y・6Z は areionskey（v10 系）でアーカイブ候補。6X（io の APP_IMPORT、1 台）は観察。
懸念: misskey.io が動かすのは io/io ブランチ（io/main と 266 コミット差、frontend に io-feedback・managed-ad など）。io/main ベースのままでよいかはオーナー判断
**追記（12-16 夕・2）**: オーナー「出そう」。フィルタ 2 つ（2.0 8bff51fedc・ota b152b2210f。NOT_REACTED を ALREADY_* と同じ扱い・ap/show の REQUEST_FAILED）を足し、
OTA 2.0.4+ota.20261216.5・2.0.5+ota.20261216.4（main）・2.0.3+ota.20261216.5（worktree）を production に（--sentry）。中身: 共有の画像（2.0.4/2.0.5 のみ）、効果音の 2 修正、io mhq.3w、フィルタ。
/check で 2.0.3（28・20006）・2.0.4（29・20007）・2.0.5（31）が新版、30 は hold。6Y・6Z をアーカイブ。
次: 版のイベントが届いたら 6T を `--in missririca@2.0.4+ota.20261216.5` で解決。6X（io の APP_IMPORT）が続くか、Spotify と共有の画像を実機で確かめてもらう
**追記（12-17）**: オーナー「2.0.5 公開しよ」。`--unhold ios:30` → `asc versions release`（READY_FOR_DISTRIBUTION）→ App Store のページ（jp・us）が 2.0.5 になってから `--store ios:2.0.5`。
/check で iOS 2.0.4 の端末に store 2.0.5 のお知らせ、2.0.5（30）に 2.0.5+ota.20261216.4。2.0.6 はオーナーが審査提出の準備済み（このチェックアウトには無い）。Android は 2.0.4 のまま
**追記（12-17）**: LTN（live-theater.net、2026.11.1-ltn.29149）の利用者の報告「リアクション絵文字が全部カラーテレビ」。原因: LTN の絵文字は表現パック（expressions/packs/usable）で配り、リアクションは _<ID> の名前で reactionEmojis の鍵が `_<ID>@.`。本家の画面は引けず dummy.png。
オーナーの指摘で、repositoryUrl は null でも providesTarball の tarball（/tarball/misskey-<版>.tar.gz）がある → variant ltn を作成（base-ltn a8f341b1dd、ririca-main-ltn 812e149c70、2.0 316bedbde1・ota 1a1585476b、37 variant）。visitor でリアクションの絵文字が出るのを確認（.playwright-mcp/variant-ltn-reaction.png）。
add-frontend-variant スキルに「0. ソースを探す」（providesTarball・tarball から作るとき）を追加（e129b0ce42）。OTA はオーナーの了承待ち
**追記（12-17 昼）**: Sentry チェック＋未対応 fork のソース探し（オーナー指示）。io を mhq.4a（ririca-main-io f601602451）、juice を +6.0（498c51193a）で作り直し、type4ny（prismisskey.space、Type4ny-project/Misskey develop、repositoryUrl で判定、ririca-main-type4ny 537ae2277f）を追加。2.0 0a9aa7190b・ota b7206c3996、38 variant。
type4ny は履歴に Cloudflare のトークンを含むコミットがあり GitHub のプッシュ保護に止まった → 本家 2026.12.0 の上に先頭のツリーだけの 1 コミットを base-type4ny に（ltn と同じ方式）。
作らない: hataskey（CherryPick 系、未回答の CherryPick の扱い）、fujisan-sky（2026.11.1 のソース非公開）、elythia（Go の別実装）、corpsekey・Sharkey・Catodon・Calckey・areionskey。tarball で新しく作れるものは LTN 以外なし。
未回答: 31（古い MiAuth のトークンでチャットが PERMISSION_DENIED）に「ログインし直すと使える」を知らせる案、CherryPick の扱い。OTA（LTN・io・juice・type4ny）はオーナーの了承待ち
**追記（12-17 昼・2）**: オーナー「OTA 出して」。2.0.4+ota.20261217.1・2.0.5+ota.20261217.1（main）・2.0.3+ota.20261217.1（worktree）を production に（--sentry、38 variant: ltn・type4ny 追加、io mhq.4a・juice +6.0）。/check で 2.0.3（28・20006）・2.0.4（29・20007）・2.0.5（30）とも新版。
次: 版のイベントが届いたら 6T・71・72・74・76（io）・77（juice）・4S（ltn）・3P（prismisskey）を --in で解決。CherryPick の考察はエージェントが実行中（読むだけ）
**追記（12-17 昼・3）**: CherryPick の考察（読むだけ、scratchpad/cherrypick/）。構造は本家 2025.10 前後とほぼ同じで、違いは名前（cherrypick-js・#cherrypick_app・cherrypick_meta）。ririca/* 25 コミットの cherry-pick は CherryPick 4.17.0 で 10 止まり・21 hunk（本家 2025.10.2 でも 9・16）。misskey-js の新規 import は standalone-share.ts の型 1 行だけ。
シェル側: 版 4.17.0 は ^\d{4} の判定に当たらず本家の最新に落ちる、isOldMiauthServer が 4.x を古い Misskey とみなす、描画の検知が #misskey_app 固定（12 秒の予備判定に頼る）。
おすすめ: (c) 規則で 4.1x を 2025.12.2 に寄せる（OTA）→ (a) yodangang を ydg-4.17-prod から variant に。hataskey は 2026.11.1 で開けているので急がない（作るならタグ hata-14.0）。オーナーの判断待ち
**追記（12-17 夕）**: オーナー「CherryPick 用の variant を作れるならそうしたい」。cherrypick（yodangang ydg-4.17-prod、ririca-main-cherrypick 5d7bf38c77、規則 ^4.1x と repositoryRules）と hataskey（タグ hata-14.0、ririca-main-hataskey 90ef117179、-hata.N）を作成。40 variant。
シェル: 規則を版の形によらず当てる・年月で読めない版は basedMisskeyVersion で近い版・isOldMiauthServer は basedMisskeyVersion で判定・描画の検知に #cherrypick_app（2.0 0844509e1b・a584659949、ota 5fef8a014e・beb8bbda09）。レビュー Critical/High なし。
懸念（オーナー判断）: 本家系の variant はサーバーの googleAnalyticsMeasurementId があると GA を読み込む（analytics.ts の initAnalytics、fork のテレメトリ止めの対象外）。OTA はオーナーの了承待ち
**追記（12-17 夕・2）**: オーナー「GA とかのトラッキングは止めたい」。src/shell/tracker-block.js（/api/meta の応答と localStorage の instance から googleAnalyticsMeasurementId・googleAnalyticsId・sentryForFrontend を null に＋GA 系の送り先への script/img/iframe・fetch・sendBeacon・XHR を止めて成功に見せる）。2.0 27e7f0f5a7・d99b3bcf0d、ota 809f95508e。
hatachanoima・chunchun.world で Google への通信 4→0 件（Chromium）。fork ririca/standalone-frontend に 2dd6188441（standalone で initAnalytics しない、push 済み）は次の全作り直しで入る。サーバーの Sentry は meta から外すだけ（SDK の素の fetch は網の外）。
OTA（cherrypick・hataskey・シェルの直し・トラッキング止め）はオーナーの了承待ち。fork の手元の standalone-frontend（worktree misskey4ririca-wt-standalone）は origin より古い
**追記（12-17 夕・3）**: オーナー「ota 出して」。2.0.4+ota.20261217.2・2.0.5+ota.20261217.2（main）・2.0.3+ota.20261217.2（worktree）を production に（--sentry、40 variant: cherrypick・hataskey 追加、CherryPick 系のシェルの直し、トラッキング止め）。/check で 2.0.3（28・20006）・2.0.4（29・20007）・2.0.5（30）とも新版。
次: 実機で GA の通信が出ないか（iOS capacitor://・Android）、yodangang.express・hatachanoima で開けるか。版のイベントが届いたら 42（CherryPick 4.17.0）などを --in で解決
**追記（12-17 夜）**: 別セッション（variant 一覧の調査）の申し送りで、cherrypick を本流（kokonect-link 4.17.0、ririca-main-cherrypick 239e8ebbf9）と yodangang（ydg-4.17-prod、ririca-main-yodangang 5d7bf38c77）に分割。41 variant。
判定: repositoryRules に first: true（版の規則より先に評価）を足し、yodangang-express → yodangang（variant-select.js・build-shell.mjs を変更）。古いシェルは yodangang.express を本流で開く。選び直しで cherrypick → yodangang に移ることをテストで確認。2.0 436a17e2d0、ota ff0f50a1d1。
kokonect.link で本流、yodangang.express で yodangang が開くのを visitor で確認。OTA はオーナーの了承待ち（申し送りの「オーナーの判断」は直接未確認）
**追記（12-17 夜・2）**: オーナー「出していいよー」。2.0.4+ota.20261217.3・2.0.5+ota.20261217.3（main）・2.0.3+ota.20261217.3（worktree）を production に（--sentry、41 variant: cherrypick を本流と yodangang に分割、repositoryRules の first）。

##### 2026-12-18 — Plan の整理のレビュー・版の体系（Plan 0024）・案内の頻度（Plan 0025）・OTA を配る相手の方針
**やったこと**: Neon の整理（完了した Plan 16 本を plans/done/ へ・コメントから計画番号を外す）をレビューし、リンク切れ 20 件・移動した Plan の冒頭の残りの扱い・
DEPRECATED.md の「残っている作業の行き先」を足してコミット（ffe97fe1da）。行き先未定: 0005 のトークンの平文保管・0011 の Android 実機での通知画像・0012 の Phase C。
Plan 0024（版名を `<ストアの版>+ota.<n>.<m>`、n=シェルの更新・m=画面の更新。オーナーの案）と Plan 0025（ストアの更新のお知らせを起動ごと・報告先の案内を起動単位で数える）を起案。
オーナー方針: **OTA は各プラットフォームの最新のストアの版にだけ配る**（CLAUDE.repo.md、3a097f845f）。例外として 2.0.2・2.0.3 には Plan 0025 を入れた最後の 1 回の OTA を出す。
**今の見立て**: 0025 は小さく、0024 より先に今の形の版名で出せる。0024 は要オーナー確認 1〜3 の回答待ち（推奨案を提示済み）。
**次の自分へ**: 0025 に着手するなら、2.0 と ota/2.0.2-2.0.3 の両方に入れ、OTA は --native 2.0.5・2.0.4・2.0.3・2.0.2 の 4 本。0024 の updater は「古い形 < 新しい形」の比べ方を先にデプロイしてから新しい形を登録する。
**気になっていること**: 方針の変更で、古いストアの版の端末には variant の更新も届かなくなる（版の不一致が Sentry に残り続けうる）。submodule misskey は ririca-main-cherrypick のまま未コミット
**追記（12-18）**: Plan 0010 を「版の不一致から variant の作り直し・新しい fork の収録を毎日自動で行う」に書き直した。オーナー方針: 確認が必要なもの（Plan 0010 に定義）以外は
production まで確認なしで出す、新しい fork も確かめが通れば確認なしで足す、作りかけを残さないよう完走の障害を取り除くことを最優先にする（入口を `node script/variant-watch/run.mjs` 1 本・
入力待ちをなくす・preflight・鍵 `~/.cache/missririca-variant-watch/lock`・段ごとの再開）。前提は Plan 0024。
**追記（12-18 夕）**: Plan 0010 の要オーナー確認を回答済みに（13:00・専用 worktree・#times-riin・2.0 の push と force push 可・許可のルールはオーナーが足す）。
実行の形はオーナー方針で「スケジュールタスクの呼び出し役が、いつもの実装セッションにメッセージを送り、`/variant-watch` スキルを実行させる」（項目 7。送り先の session_id は呼び出し役を作るときに確かめる）。
variant の訳語「画面」を「フォーク」「バージョン」「フォーク・バージョン」に改めた（シェルの System Message・CHANGELOG・Plan・docs/design.md。提出済みのストアの文面は変えていない）。OTA にはまだ出していない。

##### 2026-12-18 夜 — Plan 0023〜0025 を終わらせて 2.0.6 で出す（オーナー方針）
**やったこと**: オーナー「0023 以降の修正を全部終わらせて、『OTA の採番が変わりました』のチェンジログでストア更新を出すときに併せて諸々出す」。
Plan 0025 を実装（95a1c0d312。お知らせは起動ごと・報告先の案内は起動単位で数える、launch-count.js）。OTA では出さず 2.0.6 に同梱。
オーナー回答: 2.0.6 の公開後、古い版（2.0.2〜2.0.5）へ最後の 1 回の OTA を出す（5f4f3bee0f。2.0.4・2.0.5 向けはブランチ ota/2.0.4-2.0.5 = dca644a893 から）。
サブエージェント 2 本が稼働中: Plan 0023（ririca/* を 14 本にまとめ直し・backup ref・force push・全 41 variant の作り直し、misskey/・frontends/・flavors.json・スキル）、
Plan 0024（版名 ota.<n>.<m>、確認 1〜3 は推奨案 (a)(b)(a)、新しい形の最初は 2.0.6。build:shell は実行しない取り決め）。
**次の自分へ**: 2 本の結果を確かめる → 品質ゲート → updater のデプロイ → シミュレータで案内の出し分け →
2.0.6（iOS・Android。Android は 2.0.4/20007 から 2.0.6/20008）: 版の更新・CHANGELOG「OTA の採番が変わりました」・store/listing の文面 →
sync:store で同梱のシェルの指紋を記録 → `--native 2.0.6 --promote` → TestFlight・AAB → hold → 審査の提出はオーナー確認。
**気になっていること**: 0023 の作り直しで全 variant のハッシュが変わるので、2.0.6 向け OTA は数百 MB になる

##### 2026-12-18 深夜 — 0023〜0025 の実装が揃い、2.0.6 のストアのビルドの手前
**やったこと**: Plan 0024 実装（60d4ba5340〜7f2e931fb5、レビュー対応 a5885d9043・3d065d0403、文書 ccc2782553）。updater をデプロイ（Version 2055ab14、オーナーの許可で実行。/check は前後で同じ）。
Plan 0023 完了（a1558da132。ririca/standalone-frontend 1af08029d2・token-signin 0bdd1c05fb、backup/ririca-*-20261218、41 variant 作り直し・ririca-main-* force push、frontends.bak/20261218-pre-0023）。
版 2.0.6（Android 20008）とチェンジログ・ストアの文面（5acaa19a91）。シミュレータ確認（iPhone 17 Pro Max）で 0024・0025 の 1〜5 が期待どおり（.playwright-mcp/p0024-sim-*・p0025-sim-*）。3 本指の診断は未確認（ツールが 2 本指まで）。
いま: フォークのサーバー名の表 FORK_SERVERS を variant-rules.json へ移すサブエージェントが稼働中（新しいフォークの追加で n が上がらないように）。
**次の自分へ**: 表の移動を確かめる → `npm run sync:store`（store-shell-hashes.json が記録される。クリーンな作業ツリーで）→ 記録をコミット →
`node script/ota-publish.mjs publish --remote --native 2.0.6 --dry-run`（ota.0.1 のはず）→ 本番 publish --promote --sentry → fastlane ios beta（sync:store:ios が再記録。同じ指紋なら差分なし）→
Android: sync:store:android → bundleRelease・assembleRelease → hold（ios:<ビルド>・android:20008）→ 審査の提出はオーナー確認。
ios/App/App/ は検証用（テスト鍵・httpsOnly false）のままなので、必ず sync:store で作り直してから組む。
**気になっていること**: 手元の misskey4ririca-wt-standalone・wt-token-signin の ririca/* は旧履歴（push しない）。2.0 は未 push

##### 2026-12-18 昼 — 2.0.6 を両ストアの審査に提出
**やったこと**: sync:store（同梱の指紋 5cf0138f…、store-shell-hashes.json をコミット）→ OTA `2.0.6+ota.0.1`（全 41 variant、33,331 件・341MB、production、ソースマップ 41 本）→
TestFlight 31・AAB/APK 20008 → hold（ios:31・android:20008）→ 2.0 を push（e6f432c65a）。オーナー「審査提出まで進めて良い」で、App Store 2.0.6（版 f4411743…、手動リリース、ビルド 31、
validate blocking 0、submission f8cd9fbf… WAITING_FOR_REVIEW）、Play 製品版 20008 (2.0.6) 完全公開を審査に送信（管理対象の公開オン）、FAD に 20008 を既存テスター 2 名へ。
調査（読むだけ）: shrimpia のノート（アップデートで独自機能が消えることがある）→ recommendVariant はフォーク > 本家で正しい。原因は resolveBootVariant の代わりの選択が手元の variant だけで判定し、
ストアの更新で同梱の 3 本に戻ると本家の最新で開くこと（取り終えて切り替わるまで）。直し方の案 A（取り終えるまで待つ／自動で切り替え／同梱を増やす／最新ではなく近い本家）・
B（taiyme・anatawa12・type4ny の repositoryRules の version を月に固定しない）・C（版の形が変わったときの保険の repositoryRules）・D（catalog が無いときに選び直さない）。
**次の自分へ**: iOS のデッキの調査の報告を待つ → オーナーに方針をもらう。承認後: unhold ios:31・android:20008 → 公開 → 完全公開後 `config --store ios:2.0.6`・`android:2.0.6` →
古い版への最後の OTA（Plan 0025 項目 3）。scratchpad の fad-testers.txt（テスターのメールアドレス）と aab206/ の削除は権限で止められた（オーナーに頼む）。
**気になっていること**: hold 中の 2.0.6 の TestFlight 端末は catalog が返らないので同梱に無いフォークを取れない（公開で unhold すれば直る）

##### 2026-12-18 夕 — App Store 2.0.6 を取り下げ、キャッシュの手当てを 2.0.6 に混ぜる
**やったこと**: オーナー「ストア更新をまたいでフォークを使い回せる目処が立つなら 2.0.6 に混ぜたい」で、App Store 2.0.6 の提出を取り下げ（submissions-cancel、版は DEVELOPER_REJECTED で残る）。
Play 20008 は審査中のまま（管理対象の公開オンなので公開されない。出し直しは 20009 で置き換える）。調査で、ストアの更新時にプラグインが capgo_downloads（中身の sha256 名のキャッシュ、
取得したファイルのハードリンク）をまるごと消すのが使い回せない唯一の理由と判明（iOS CapacitorUpdaterPlugin.swift 1199・Android 3111 の cleanupDeltaCache）。9.1.4 でも同じ。
サブエージェント 3 本が稼働中: (1) variant の選び方（近い本家に落とす・取り終えたら自動で切り替え・repositoryRules の月の固定を外す・保険の規則・catalog 無しで選び直さない）、
(2) io のストリームの挿入をまとめる（fork、ririca-main-io に積む）、(3) Capgo の patch（キャッシュを消さない＋リンク数 1 の刈り込み）とシミュレータ・エミュレータでの確認。
デッキの利用者には返信しない（オーナー）。
**次の自分へ**: 3 本の報告を確かめる → 品質ゲート → build:shell → 版はそのまま 2.0.6（ビルド 32・Android 20009）で sync:store → OTA を `--native 2.0.6` で出し直し（シェルが変わるので n が上がる。CHANGELOG の見出しを --dry-run で確かめる）→
fastlane ios beta → AAB/APK 20009 → hold（ios:32・android:20009）→ App Store 2.0.6 にビルド 32 を紐付け直して提出、Play は 20009 で製品版を作り直して送信（提出はオーナー了承済みの範囲か確かめる）。
**気になっていること**: (1) の CHANGELOG の見出しは `### アプリ 2.0.6+ota.1` で書くよう頼んだが、ストアの版に入るなら n=0 の同梱になる。ストアの節に書き直す要

##### 2026-12-18 夜 — 2.0.6 に混ぜる 3 つが揃った（出し直しはオーナー確認待ち）
**やったこと**: (1) variant の選び方 071032fc3c・1e9cbe587f・レビュー対応 31064e4722（近い本家へ倒す・タイムラインのトップで書きかけ・添付・送信の途中が無ければ自動で切り替え・repositoryRules の下限・保険の規則 26 本・catalog 無しで保存しない。test 443）。
(2) io のストリームの挿入を 1 秒ごとにまとめる（fork d1a049b835、ririca-main-io、c1cb7867b4、build:shell 済み）。(3) capacitor-updater の手当て 5d461eae44（ネイティブの変化でキャッシュを消さない、iOS は刈り込み付き。ストアの更新後の取り直し iOS 799→3 件・Android 803→4 件。Android はハードリンクが作れず刈り込みなし＝キャッシュが増え続ける）。
**次の自分へ**: 出し直しの手順: Android の versionCode を 20009 に → `npm run sync:store`（store-shell-hashes.json が新しいシェルで記録される。コミット）→ **2.0.6 向け OTA を出し直す**（今の production の 2.0.6+ota.0.1 は古いシェル。ビルド 32 にそのまま配ると古いシェルに戻るので、`--variants-only` で 2.0.6+ota.0.2 にする〔ストアの同梱と同じシェル＝n 0〕。--dry-run で版名と警告を確かめる）→ fastlane ios beta（32）→ AAB/APK 20009 → hold ios:32・android:20009 → ASC 2.0.6 にビルド 32 を紐付けて提出、Play は 20009 で製品版を作り直して送信、FAD。
**気になっていること**: Android のキャッシュの刈り込み（更新時刻か manifest の記憶で）。ネイティブの www は今 全 variant で sync 済み（sync:store で組み直す）

##### 2026-12-19 — 2.0.6 を両ストアに出し直した（ビルド 32・20009）
**やったこと**: versionCode 20009（319a346d20）→ sync:store（同梱のシェル b22cd1fa…、b20fd65d71）→ OTA `2.0.6+ota.0.2`（--variants-only、n=0、862 件・8.6MB、production、a19adcabed）→ TestFlight 32 → AAB/APK 20009・FAD 2 名 →
hold ios:32・android:20009 → App Store 2.0.6 にビルド 32 を紐付けて提出（9eba1745…、WAITING_FOR_REVIEW、手動リリース）→ Play 製品版 20009 を審査に送信 → 新機能の文面に 3 点追記（415da75d1d）→ push（02383743f7）。
**次の自分へ**: Play の 20008 は承認済みで「変更の公開準備完了」に残っている。公開の概要で押すと 20008 が出るので、20009 の承認後に公開するときは中身を確かめる。承認後: unhold ios:32・android:20009 → 公開 → 完全公開後 `config --store ios:2.0.6`・`android:2.0.6` → 古い版への最後の OTA（Plan 0025 項目 3）。
**気になっていること**: scratchpad の aab209/ の削除が権限で止められた。Android の差分のキャッシュは刈り込まれない

##### 2026-12-19 — 2.0.6 を両ストアで公開・古い版へ最後の OTA（Plan 0023〜0025 完了）
**やったこと**: App Store 2.0.6（ビルド 32）を `--unhold ios:32` → `asc versions release` で公開、Play 20009 を unhold → 公開（20008 は差し替え済みで未公開）。hold は全部外した。
ストアのページ（itunes lookup jp・us、Play）が 2.0.6 になってから `config --store ios:2.0.6`・`android:2.0.6`。古い版へ最後の OTA（Plan 0025 項目 3）: 2.0.5/2.0.4+ota.20261219.1（ota/2.0.4-2.0.5、worktree ../missRirica-client-wt-ota-205、472f64155f）、
2.0.3/2.0.2+ota.20261219.1（ota/2.0.2-2.0.3 に 95a1c0d312 を移植 36557f12de・b3cf9df388）。/check で全 7 ビルドが新版・store 2.0.6。TODO・Plan 0023〜0025・CLAUDE.repo.md（OTA を配る相手は 2.0.6）を更新。
**次の自分へ**: 次は Plan 0010（variant の自動更新）。OTA は 2.0 から `--native 2.0.6` だけ。ota/* の 2 ブランチと worktree 2 つ、scratchpad の aab209/ の片付けはオーナー判断。Android の差分のキャッシュの刈り込みは未着手。
**気になっていること**: 古い版向けのお知らせは Web で確かめたが、初回の読み込みで出なかった（偽の Capacitor が置き換えられたためと見立て。実機未確認）

##### 2026-12-19 — Plan 0010 の項目 1〜6・8 を実装（未 push・本番未実行）
**やったこと**: サブエージェントが `node script/variant-watch/run.mjs`（段 collect→build→verify→push→commit→publish→check→report、鍵 ~/.cache/missririca-variant-watch/lock、state.json で再開、preflight、
専用 worktree ../missRirica-client-wt-variant-watch、分類 A〜F の純関数、`/variant-watch` スキル、knowhow variant-watch-automation.md）を実装（54b96ec96e・51e58feed9・0e33bf4782・005ae3b56a。test 476）。
`--dry-run --try-build kinel` で統合・ビルド・visitor の確かめまで通った（本体の frontends/ は変えていない）。コードレビューと文書レビューを並行で起動。
**次の自分へ**: レビューの指摘を直す（とくに「2.0 への push で手元の未 push のコミットまで出す」）→ push → 項目 7（13:00 のスケジュールタスクがこのセッション〔local_68f15731…〕に `/variant-watch を実行して` を送る）→
オーナーに許可のルール `Bash(node script/variant-watch/run.mjs *)` などを足してもらう → 初回の本番の実行は push の前で止めて様子を見る。
**気になっていること**: 共有の misskey に vw/ririca-main-kinel とローカルタグが残っている（害なし）

##### 2026-12-19 13:40 — Plan 0010 項目 7 と初回の本番の実行
**やったこと**: レビュー指摘の対応（facfe026e0・bfb9b86407）を push、スケジュールタスク missririca-variant-watch-call（毎日 13:00、このセッションへ `/variant-watch`）を作成（994fe72151）。
初回の本番の run（20261219-131444）は npm test がデータ依存で 3 本とも落ち、除外 1 行のコミット（5e4285641b）だけ push、配った版が無いのに check が NG で終了 1。
修正 1b26c9d608（テストを fixtures に、配った版が無ければ check を通す、版の規則の fork は接尾辞まで照合）。hanami は手直し cd68f24190 が版を 29936 で固定していて確認が必要になる。
**次の自分へ**: 本番の run をもう一度。hanami は (a) 手直しを作り直す (b) 版をコミット数で付け直す指定、をオーナーに聞く。
**気になっていること**: スケジュールタスクに許可のモードが保存されていない

##### 2026-12-19 14:20 — variant-watch の本番 2 回完走（2.0.6+ota.0.3・0.4）
**やったこと**: 本番 run 20261219-132932 で kinel（作り直し）・buiso（新しい fork）を 2.0.6+ota.0.3 で production。hanami は版の固定（手直し cd68f24190）で確認が必要に。
オーナー「b で」で、flavors.json の `versionFromCommitCount`（ririca-統合.sh が base のコミット数で版を付け直す、script/lib/flavor-version.mjs）を作り cd68f24190 を外した（ebe45f4ac3）。本番 run 20261219-140609 で hanami 29942 を 2.0.6+ota.0.4、7M・7J は自動で解決。
**次の自分へ**: Plan 0010 の残りの完了条件: 13:00 の呼び出しからの完走（明日）、作りかけが残らないこと、対話のセッションとの鍵の衝突なし。7C は次の実行で解決される。
**気になっていること**: スケジュールタスクに許可のモードが保存されていない（明日 13:00 に確認で止まるかを見る）

##### 2026-12-20 13:30 — 13:00 の呼び出しから variant-watch が完走（2.0.6+ota.0.6）
**やったこと**: 12-19 夜に jiskey を手で追加（84c93f3564、2.0.6+ota.0.5）。12-20 13:00 の呼び出しで run 20261220-131443: voskey（作り直し）・nicomedkey（新しい fork）を 2.0.6+ota.0.6 で production、7C を自動で解決。
確認が必要: ltn（tarball）・shrimpia（scripts/check-version.mjs が増えた）・tempura（lockfile・scripts・依存が増えた）。inokashiraskey は上限で次回。鍵は空き、state は done。Plan 0010 の完了条件は残り 1 つ（対話のセッションとの鍵の衝突）。
**次の自分へ**: オーナーに shrimpia・tempura の依存の差分を確かめるか聞く。ltn は新しい tarball から base-ltn を作り直す手作業
**気になっていること**: なし

##### 2026-12-20 15:10 — ltn を 2026.12.0-ltn.29225 の tarball で作り直し（2.0.6+ota.0.9）
**やったこと**: 鍵（manual、ltn-rebuild）を取り、live-theater.net の tarball（misskey-2026.12.0-ltn.29225.tar.gz、sha256 8ac9ec26…）を本家 2026.12.0 と比べた。依存・ビルドの入口の差分は前回（2026.11.1-ltn.29149）と同じで、違いは lockfile の storybook-addon-misskey-theme の peerDependencies の記述だけ。
本家 2026.12.0 の上に 1 コミットの base-ltn（82720dde99）→ 統合（rerere で自動、ririca の差分は前回と同じ）→ 手直し 2184ef2197 を積み直し（ririca-main-ltn b1a0bda111）→ ビルド・push。reviewed-bases.json に記録（425aeaf1a6）。
visitor で 2026.12.0-ltn.29225-ririca.0 が開き、表現パックのリアクションが出る（.playwright-mcp/variant-ltn-29225-*.png）。OTA 2.0.6+ota.0.9 を production（ltn だけの更新）、/check で ios・android とも ltn が新版。variant-watch の分類は F（配信済み）になり、持ち越しは次の run で外れる。
**次の自分へ**: 版のイベントが届いたら `npx sentry issue resolve MISSRIRICA-7T --in missririca@2.0.6+ota.0.9`。LTN の版が上がるたびに同じ手作業（flavors.json の ltn の注記）。
**気になっていること**: visitor の画面で live-theater.net の /api/stats が CORS で失敗する（サーバー側の設定。画面の統計の 1 か所だけ）

##### 2026-12-20 — 形式手法のセッションの修正（アプリの更新の案内）を 2.0 に取り込み（OTA は次のシェルの更新と一緒）
**やったこと**: 「[missRirica-client]形式手法(TLA+/Lean)でバグ探索」のセッション（worktree ../missRirica-client-wt-formal、未コミット）の修正を 2.0 に当てた（b4865f74af）。
noticeApplied はシェルが変わった版だけ、otaApplied と n の印をトーストの直前で書く（先に書くと、前面に出る前に終わったとき案内しないまま案内済みになる）。formal/ota-notice（TLA+・台帳）とテストも。test 506・lint・TLC 4 設定とも期待どおり。
**次の自分へ**: オーナー判断で単独では出さない。**次にシェルを変えて OTA を出すとき（n が上がる最初の版）に一緒に入る**ので、CHANGELOG のその版の節に「アプリの更新の案内が出ないことがあったのを直した」の 1 行を足す。
**気になっていること**: 台帳の「ドメインへの質問」2 つ（O2 の言い直し・Plan 0024 の表の「n が違う」）はオーナー未回答。worktree wt-formal の片付けはオーナー判断
