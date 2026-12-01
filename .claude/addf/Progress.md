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

### 現在のタスク: Plan 0003 — プッシュ通知（FCM 中心の中継構成）

knowhow フィルタ: 省略（同セッションで全読み済み + 本 Plan 向けの新規知見は無いことを確認済み）。
CLI 状況: wrangler 認証済み（Cloudflare アカウントあり）。firebase / gcloud 未導入 →
フェーズ1（中継実装・テスト）を先行し、認証が要る作業はまとめてオーナーに依頼する。

#### サブタスクチェックリスト

- [x] フェーズ1: 中継サービス（`relay/`、デプロイ済み: https://missririca-push-relay.riinsworkspace.workers.dev、KV: SUBS）
  - [x] 購読 API（POST /subscriptions、DELETE は deleteToken 必須）
  - [x] WebPush 受信（RFC 8291 / aes128gcm 復号。購読消滅・失効時は 410）
  - [x] FCM HTTP v1 送信（実装済み。secret 未設定時は復号ログのみのモード）
  - [x] 復号のユニットテスト（RFC 8291 テストベクタ + 改ざん・誤 auth の失敗系、4件通過）
  - [x] ラウンドトリップ検証: 購読発行 → 独立実装の送信側暗号化で POST → 復号 201 → 削除 403/200 → 削除後 410
- [x] Firebase: 既存 `missririca` プロジェクトを発見・流用。小文字パッケージ（1.x の実 applicationId と一致）で Android アプリを新規登録、google-services.json 配置（gitignore）。service account 鍵 → wrangler secret 投入後に即削除
- [x] デプロイと疎通確認。**dev1 の Misskey からの送信は不可と判明**: web-push lib が VAPID subject に https/mailto を要求し、dev の http URL で送信前に失敗（本番 https では非問題。Misskey は送信を試行 = 経路は成立）。代替として Misskey と同一の web-push 3.6.7 で実暗号化送信し、復号互換と FCM 認証を確認
- [x] フェーズ2: シェル統合（@capacitor-firebase/messaging@7.5.0。ログイン時に権限→トークン→中継購読→sw/register、アカウント削除時に後始末。iOS は APNs キー設定まで無効化）
  - 踏んだ罠: バンドラ無し構成では `Capacitor.registerPlugin` が無く `Capacitor.Plugins.FirebaseMessaging` を使う / 中継への WebView からの fetch は CORS 対応（OPTIONS + ヘッダ）が必要
- [x] E2E: google_apis イメージの GMS で FCM トークン取得可。実購読（dev1 の sw_subscription に登録確認）へ web-push で送信 → 中継復号 → FCM → **エミュレータに端末通知表示**（docs/images/phase3-push-*.png）
- [ ] フェーズ3: 通知整形・タップ導線（最小）
- [ ] 品質ゲート・knowhow・アーカイブ・コミット

#### 日記

##### 2026-12-01 17:45 — Plan 0003 着手（フェーズ1を認証なしで先行）
**やったこと**: CLI 棚卸し。wrangler 4.167 認証済み、firebase/gcloud 未導入。
**今の見立て**: 中継は missRirica-client リポジトリ内 `relay/` に置く（push 中継はクライアントの付属物で、Plan・統合と同じ場所で管理するのが追いやすい）。復号は WebCrypto（ECDH P-256 + HKDF + AES-128-GCM）で自前実装し、RFC 8291 付録のテストベクタで検証する。
**次の自分へ**: FCM 送信前に Misskey が purge 用に見る応答コード（410 で購読削除）を尊重すること。service account の鍵はリポジトリにもチャットにも残さず `wrangler secret put` へ直接。
**気になっていること**: Android の通知受信 E2E は google_apis イメージの GMS で FCM が動くか（Play 版でないと FCM トークンが取れない可能性）。フェーズ2で確認する。

> 新しいタスク開始時は以下の構造で記録する:
> `### 現在のタスク: <Plan 名>` → `#### サブタスクチェックリスト` → `#### 日記`（運用ルール 3.5 の4項目書式）

##### 2026-12-01 18:00 — フェーズ1完了・オーナー依頼事項の整理
**やったこと**: relay/ を実装・テスト・デプロイ。dev1 への VAPID 設定（admin/update-meta）は権限クラシファイアに止められたためオーナー判断へ。代替として送信側暗号化を自前実装したラウンドトリップで中継単体の E2E を完了。firebase-tools / gcloud の導入を開始（認証はオーナー）。
**今の見立て**: 残りの前提は (1) firebase login (2) gcloud auth login (3) dev1 の VAPID 設定可否。(3) が通れば Misskey 実機からの経路確認ができる。
**次の自分へ**: Firebase 認証後の手順: `firebase projects:create missririca`（ID 衝突時は接尾辞）→ `firebase apps:create android space.riinswork.missririca` → `firebase apps:sdkconfig android` → google-services.json を android/app/ へ（gitignore）。service account は `gcloud iam service-accounts keys create` → 即 `wrangler secret put FCM_SERVICE_ACCOUNT` → 鍵ファイル削除。
**気になっていること**: FCM を使うには Firebase コンソール側で Cloud Messaging API (V1) が自動有効のはず。だめなら gcloud services enable fcm.googleapis.com。

##### 2026-12-01 18:55 — フェーズ1・2 完了、E2E 成功
**やったこと**: チェックリストどおり。Misskey 送信部のみ dev 環境の http 制約で実射不可（本番 https で解消する性質を確認済み）。
**今の見立て**: 残りはフェーズ3（通知整形: Misskey 通知種別→タイトル/本文、タップ導線）とフェーズ4（push-hooks 要否判断 = 不要見込み）、品質ゲート。整形は relay/src/fcm.ts の summary 部を置き換える形。
**次の自分へ**: 品質ゲート（コード・ドキュメントレビュー）はフェーズ3実装後にまとめて。diff-spec U5 の更新もその時に。dev1 の VAPID 鍵はオーナー承認を得て設定済み（up --seed で消える）。
**気になっていること**: 通知アイコンが Android のデフォルト（白丸）— 整形時に small icon 設定を検討。
