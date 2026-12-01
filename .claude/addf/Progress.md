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

### 現在のタスク: Plan 0009 — マルチ frontend 同梱とバージョン切り替え

#### サブタスクチェックリスト

- [ ] 項目1: ririca-統合.sh の flavor 対応（--base / --flavor、ririca-main-<flavor> 生成）
- [ ] misskey submodule にリモート io / mistems を追加・fetch（upstream タグも取得）
- [ ] flavor ビルドの導線: 統合 → pnpm build → frontends/<flavor>/ へ退避（新スクリプト）
- [ ] mistems flavor の統合・ビルド（コンフリクト実測を兼ねる）
- [ ] upstream 安定タグ flavor の統合・ビルド（まず最新 1 本。月次タグの量産はコマンド化して後続）
- [ ] 項目2+3: build-shell.mjs の variant マップ化と言語間引き（ja-JP / ja-KS / en-US）
- [ ] 項目4: ランチャの variant 選択（台帳 frontendVariant・/api/meta 自動推奨・手動上書き）
- [ ] 退行ゲート: 現行相当 flavor で従来どおり起動すること
- [ ] シミュレータ検証（レーン実行中は sync / xcodebuild を回さないこと）
- [ ] lint・コミット・push・CLAUDE.repo.md 手順追記

#### 日記

##### 2026-12-01 21:30 — Plan 0009 着手
**やったこと**: 設計決め。flavor 成果物は `frontends/<flavor>/`（リポジトリ直下・gitignore）に退避して submodule のブランチ切替に耐える構成とした。
**今の見立て**: 並行で Plan 0007 セッションが TestFlight レーン（ビルド5）を実行中。`npm run sync` と xcodebuild は共有 DerivedData / public を触って衝突するため、レーン完了通知までは統合・fetch・スクリプト編集・frontend ビルド（misskey/ 内で完結）だけを進める。
**次の自分へ**: 今日の教訓: 同一チェックアウト並行時は sync↔xcodebuild の重なりが事故る（ハッシュ名ファイル消失）。build:frontend 中の www は触られても良いが、逆は駄目。
**気になっていること**: io / mistems ベースへの ririca/* squash merge のコンフリクト量が未知。多ければ flavor 別ブランチ分岐（Plan 記載の許容）に切り替える。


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

### 現在のタスク: Plan 0008 frontend 内ログイン（ネイティブセッション）対応

> 並行: 上の「実機フィードバック対応」タスクは別セッション（Plan 0003 担当）のもの。
> このタスクは Plan 0008 セッションが src/shell を担当する（ios/・www/ はビルド作業と競合しうるため注意）

#### サブタスクチェックリスト

- [x] 項目1 検証スパイク: クロスオリジン signin の可否
      → **No-Go**（signin-flow は SigninApiService.ts:85 で ACAO を自オリジン固定。dev1 と misskey.systems の両方で実測確認）
      → 代替: CapacitorHttp（core 同梱のネイティブ HTTP。CORS の外側）で signin-flow を呼ぶ方式に転換
- [x] 項目2: パスワードログイン UI とネイティブ HTTP signin（2FA totp 対応・passkey は案内のみ）
- [x] 項目2: tokenKind の記録（native/miauth/manual）と購読制御（miauth スキップ・403 で pushUnavailable 恒久スキップ）
- [x] 項目3 最小: アカウント行の「通知オフ」表示（本格的な UI 並び替えはオーナー確認待ちのまま）
- [x] script/dev-login.mjs（トークンを出力しない検証スクリプト。dev1 で全ステップ OK）
- [x] 隣接バグ修正: ローカルホストの https 誤補完 / sw/unregister の必須3パラメータ欠落（常時 400）/ ランチャ配下の [hidden] 無効化
- [x] lint・build:shell 通過
- [x] シミュレータ E2E（2026-12-01 21:17）: dev1 へのパスワードログイン → TL ブート →
      **sw/register 成功**（dev1 側に登録が残存することを show-registration で確認）。
      FCM 配送はシミュレータのトークンを FCM が UNREGISTERED と返し中継が自動削除
      （設計どおり。APNs 配送はシミュレータ制約 — 実機の human-judgment で確認）
- [x] 品質ゲート: コードレビュー（Critical/High なし。Medium 3件 — 再ログイン時の
      native 格下げ防止・CapacitorHttp 応答の JSON.parse 保護・dev-login の本番ガード — を修正、
      Low も 2FA コードのリセット・FCM トーストの抑制等を反映）、doc レビュー
      （Plan 本文の旧設計残り W1〜W4 を修正、knowhow へ CapacitorHttp 方式を記録）
- [x] コミット（__ririca ブリッジ拡張ハンク含む — 親セッションとの合意どおり）

#### 日記

##### 2026-12-01 20:55 — 項目1 スパイク完了、設計転換
**やったこと**: signin-flow の CORS を実測し、Misskey 本体が応答の ACAO を自オリジン固定にしていることを特定（プロキシではなく SigninApiService の明示実装）。Plan の当初案「visitor で frontend 内ログイン → 台帳取り込み」は現行 Misskey では成立しないと確定。CapacitorHttp（@capacitor/core 同梱、ネイティブ層の HTTP なので CORS 非適用）で signin-flow を直接呼び、シェル自前のパスワードログインフォームでネイティブトークンを得る方式に転換した。
**今の見立て**: CapacitorHttp は core の iOS framework に同梱確認済み。`Capacitor.Plugins.CapacitorHttp` がブリッジ登録済みかはシミュレータ E2E で確認する（確信度85%）。
**次の自分へ**: E2E は iOS シミュレータ + dev1.localhost:3080（ATS は localhost サブドメイン許可済み・VAPID 設定済み）。user01 のパスワードが不明なら dev 管理 API でテストユーザーを作る。
**気になっていること**: パスキー必須アカウントと signin CAPTCHA 有効インスタンスは非対応のまま（エラー文言で案内）。項目3 の本格 UI はオーナー確認待ち。

##### 2026-12-01 21:40 — dev-login スクリプト化と隣接バグ3件（フォークセッションで実施）
**やったこと**: E2E 中にトークンファイルの読み出しがクラシファイアに止められた件を受け、オーナーと相談のうえ「signin → トークン → sw/register 検証」を script/dev-login.mjs に閉じ込めた（固定テストユーザー pushtest01 を招待コード経由で自動作成。値は出力しない。dev1 で全ステップ OK）。過程で3件の隣接バグを修正: (1) スキーム無しローカルホストが https に補完され SSL エラー（シミュレータ E2E の失敗の有力原因 — normalizeInstanceUrl を http に倒した）(2) sw/unregister は endpoint/auth/publickey の3点必須で、既存実装は endpoint のみ送信 → 常に 400 で保留リスト行き（entry.push に鍵を保存し3点送付に修正）(3) ランチャの label スタイルが [hidden] を打ち消し確認コード欄が常時表示（#launcher [hidden] で対処）。lint・build:shell 通過。
**今の見立て**: シミュレータの前回の失敗（SOMETHING_HAPPENED_IN_PROMISE）は https 誤補完で dev1 に SSL 接続しようとしたのが有力原因。(1) の修正後に再試行すれば通る見込みが高い（確信度75%）。
**次の自分へ**: npm run sync → シミュレータ再ビルド → クリーン再インストール → パスワードログイン E2E の再試行から。resubscribe 後は relay KV に dev1 の購読が残るので、終わったら掃除を忘れずに。トークンや dev パスワードの値はチャット・ツール入力に出さず、dev-login.mjs か page.evaluate 内で完結させる（my-environment.md の再発防止に準拠）。
**気になっていること**: 未コミット差分が大きくなっている（私の Plan 0008 分 + 親セッションの __ririca ブリッジ拡張ハンク。コミット時は後者を含めてメッセージに明記する約束）。

##### 2026-12-01 21:35 — シミュレータ E2E 成功、品質ゲート完了
**やったこと**: 再ビルド後の E2E で dev1 へのパスワードログイン → TL ブートが成功（https 誤補完の修正が効いた）。「購読が作成直後に削除される」現象は、sw/register 成功後の初回配送で FCM がシミュレータのトークンを UNREGISTERED と返し中継が自動削除したもの（dev1 側に登録が残っていることを show-registration で確認 = クライアント経路は完動）。レビュー2種の指摘を反映: M1 native 格下げ防止、M2 JSON.parse 保護、M3 dev-login の本番ガード、L4/L7/L8、doc W1〜W4（Plan 本文の旧設計を実装に合わせて全面更新）、S1〜S3（knowhow に CapacitorHttp 方式・sw/unregister 3点必須・シミュレータ E2E の読み方を記録）。
**今の見立て**: Plan 0008 の残りは「実機で通知受信」（human-judgment）と項目3 の UI 並び（オーナー確認）のみ。TestFlight 次回ビルドにこの差分が乗れば実機確認できる。
**次の自分へ**: 実機確認の前に fastlane ios beta の再実行が要る（この差分は www 再組み立て済みだが TestFlight 未反映）。misskey.systems で実機確認する際は、オーナーに「パスワードでログイン」経路を使ってもらうこと（MiAuth では通知不可）。
**気になっていること**: 2FA（totp）の実フローとパスキーアカウントの文言は実機未確認。CapacitorHttp の例外形（接続失敗時）が TypeError でない可能性（レビュー M2 後段）は E2E では未遭遇のため残置。

##### 2026-12-01 21:33 — ビルド 5 を TestFlight にアップロード（元セッション）
**やったこと**: オーナーの指示で 934420cb23（Plan 0008 差分 + ブリッジ拡張）を `fastlane ios beta` でアップロード。ビルド番号 5 に自動採番され、aps-environment=production のレーン内検証も通過。
**今の見立て**: 実機確認の準備が整った。オーナーが TestFlight でビルド 5 に更新 →「パスワードでログイン」で misskey.systems に入り直す → アプリをバックグラウンドにして通知を発生させる、で human-judgment が取れる。
**次の自分へ**: 通知受信の報告が来たら Plan 0008 完了条件と Plan 0003 の human-judgment を更新し、Progress をアーカイブする。来ない場合は relay のログ（npm run tail）で購読と配送のどこで止まるかを切り分ける。
**気になっていること**: なし。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）
