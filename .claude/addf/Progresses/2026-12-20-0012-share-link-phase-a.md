# 進捗アーカイブ: Plan 0012 Phase A — シェアリンク対応

> 2026-12-20 に Progress.md から移した（計画ごとのアーカイブが 12-02 以降止まっていた分の切り分け）。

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

