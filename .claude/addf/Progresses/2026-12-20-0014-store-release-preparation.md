# 進捗アーカイブ: Plan 0014 — 本番配布の準備

> 2026-12-20 に Progress.md から移した（計画ごとのアーカイブが 12-02 以降止まっていた分の切り分け）。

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

