# Plan 0012: シェアリンク対応（URL スキーマとアクションシートから投稿画面へ）

## 実装状況: Phase A + B + 画像共有 実装済み・**Phase B の配布対応も完了**（2026-12-02）— Phase A（スキーマ・ActionSheet 選択・/share 着地）に加え、iOS Share Extension（App Group + RiricaShare ローカルプラグイン）と画像共有（拡張/Android から受領 → 選択アカウントのドライブへアップロード → fileIds で添付）を実装。シミュレータ E2E: 写真アプリ → 共有シートの MissRirica → アプリへ戻る（コールドスタート / resume の両経路）→ 選択 → 画像添付の投稿フォーム → dev1 へ実投稿まで確認。配布対応: ポータルに App Group `group.space.riinswork.missririca` と App ID `space.riinswork.missririca.share` を登録し両 App ID に Group を割当（Chrome 代行）、fastlane に拡張の sigh + provisioningProfiles マッピングを追加。**TestFlight ビルド 10 で拡張込みアップロード成功 — toggle_share_extension.rb の毎回実行は不要になった**。残: 実機での共有シート動作確認（拡張→本体自動起動含む）、Android 共有シート実操作、Phase C（共有先既定記憶）。

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: Phase C（共有先の既定を覚える）は**行き先未定**。実機での共有シートの確認は iOS・Android とも済み

**既知の制限**: 拡張 → 本体の自動起動（responder chain openURL）はシミュレータで不発。拡張は「MissRirica を開くと投稿画面になります」と案内し、ユーザーがアプリを開くと着地する（実機での自動起動は TestFlight で要確認）。
**残作業**: TestFlight 配布対応 — Apple Developer ポータルでの App Group 識別子（group.space.riinswork.missririca）と拡張 Bundle ID（space.riinswork.missririca.share）の登録、fastlane レーンの拡張署名（sigh）対応。Android の共有シート実操作検証（ビルドは通過）。

> 出典: オーナー指示（2026-12-02、「任意のスキーマから投稿画面を開いて、目的のサーバーの
> 目的のユーザーの投稿画面を開いて本文にペーストしたい。アクションシート対応も」）

## 関連 Plan・ドキュメント

- [Plan 0009](0009-multi-frontend-variants.md) — variant 機構と深いパスでの boot（本 Plan の前提）
- [Plan 0011](0011-per-account-notification-filters-and-reaction-emoji.md) — iOS 拡張ターゲット
  （NSE）の判断（Questions.md Q5）。Phase B の Share Extension と署名・レーン作業を共有できる
- knowhow: `misskey-standalone-frontend.md`（シェルのアセット絶対パス必須・深いパス boot）

## 目的

他アプリからの共有（アクションシート）や任意の URL スキーマ起動で、選んだアカウント
（= サーバー × ユーザー）の投稿画面を本文プリフィル付きで開けるようにする。

## 成立の根拠（起案時に実物確認済み）

- Misskey frontend には **`/share` ページが既にある**（PWA share_target 用、全 variant 共通。
  2026-12-02 に ririca-main-2026.11.1 で確認）。`?text=&url=&title=` で投稿フォームが
  本文入りで開き、`visibility` / `localOnly` / `replyId(-Uri)` / `renoteId(-Uri)` /
  `visibleAccts` / `fileIds` も受ける → **投稿画面への着地に fork 拡張は不要**
- シェルは深いパスからの boot に対応済み（アセット絶対パス化、2026-12-02）。
  選択アカウントのプロファイルへ切り替えたうえで `/share?...` の位置から boot すればよい

## 変更内容（フェーズ構成）

### Phase A: URL スキーマ + Android 共有 + アカウント選択（審査リスクなし・fork 変更なし）

1. **スキーマ登録**: `missririca://share?text=&url=&title=&account=<entryId>`
   - iOS: Info.plist の CFBundleURLTypes。Android: intent-filter（scheme）
   - 受信は Capacitor App プラグインの `appUrlOpen`。シェルがペイロードを
     sessionStorage（`ririca:pendingShare`）に置く
2. **Android アクションシート**: MainActivity に `ACTION_SEND`（text/plain）の intent-filter を
   追加し、intent extras を WebView へ渡す小さなネイティブコード（拡張ターゲット不要）
3. **アカウント選択（シェル）**: pendingShare があるとき
   - アカウントが1つ → そのまま続行
   - 複数 → **@capacitor/action-sheet の `showActions()`** で選択肢を出す
     （項目は「名前（@username）— ホスト」のテキスト。オーナー了承 2026-12-02。
     自前 UI を作らず、ネイティブの見た目とキャンセル挙動を流用する。
     Web プレビューはプラグインのフォールバック実装で動く。アバター付きの
     リッチな選択 UI が欲しくなったらランチャ改造に切り替える）
   - `account=` 指定があり台帳に実在すればスキップ
4. **着地**: 選択エントリへ `switchStorageProfile` → `history.replaceState` で
   `/share?text=...` に位置を合わせて boot。投稿完了/キャンセル後の挙動は share.vue の
   既定（そのままそのアカウントで滞在）でよい
5. **検証**: dev1 で `missririca://`（シミュレータは `xcrun simctl openurl`、Android は
   `adb shell am start` / 実共有）→ アカウント選択 → 本文入り投稿フォーム → 投稿まで

### Phase B: iOS アクションシート（Share Extension。要オーナー判断 — Q5 の NSE と抱き合わせ推奨）

- 新しい app extension ターゲット（Bundle ID `<app>.share` 等）+ **App Group**
  （ペイロード受け渡し用）。署名プロファイルと fastlane レーンの対応が必要
- 拡張は**アカウント選択をしない**（台帳は WebView の localStorage にあり拡張から読めない）。
  共有テキスト/URL を App Group に書き、本体アプリを開くだけ
- 拡張 → 本体起動は公式保証のない操作。実装順:
  (a) responder chain 経由の `openURL` ワークアラウンド（実績多数・審査リスクあり）で作る
  (b) 審査で弾かれたら「保存して完了 →『MissRirica を開くと投稿画面になります』表示」に落とす
  本体側は起動/フォアグラウンド復帰時に App Group を確認して pendingShare に合流させる
  （この合流点を Phase A で作っておく）
- fastlane: sigh で拡張用プロファイル取得、Archive 対象への拡張の同梱、
  `ensure_no_dev_server_url` 等の既存ガードの整合を確認

### Phase C: 後続（任意）

- 画像・ファイル共有: `/share` の `fileIds` は事前アップロードが前提なので、シェルが
  選択アカウントのトークンでドライブへアップロードしてから渡す（API: drive/files/create）
- 共有元ごとの既定アカウント記憶、visibility の既定指定
- アプリ内の「今の画面にオーバーレイで投稿フォーム」（fork 拡張が要る唯一の形。
  需要が出たら別 Plan）

## 影響範囲

- `src/shell/launcher.js`（pendingShare・ActionSheet での選択・着地）、
  `package.json`（@capacitor/action-sheet 追加 + `npm run sync`）
- `ios/App/App/Info.plist`（スキーマ）、Phase B で Xcode プロジェクト + fastlane
- `android/app/src/main/AndroidManifest.xml` + MainActivity（スキーマ・ACTION_SEND）
- fork・relay: 変更なし（Phase C の画像対応まで）

## テスト方針

- Phase A: シミュレータ/エミュレータでスキーマ起動 E2E（単一・複数アカウント・account 指定・
  不正 account 指定）。webview-dev-mode で選択 UI の反復。dev1 への実投稿まで1回通す
- Phase B: TestFlight 実機で共有シート → 投稿画面（human-judgment）。
  審査提出前に (a) 案のリジェクトリスクをオーナーに明示する

## 破壊的変更の許容範囲

- なし（既存フローへの追加のみ。pendingShare が無いときの挙動は従来どおり）

## 要オーナー確認

1. **Phase B（iOS Share Extension）をやるか、その時期**: App Group・署名・レーンに手が入るため、
   Q5 の NSE（通知画像）と同じタイミングでまとめて実施するのを推奨
2. ~~スキーマ名~~ → **`missririca://` で確定**（2026-12-02 オーナー回答。2.0 の Info.plist に
   既存スキーマ定義は無いことを確認済み）
3. 複数アカウント時、毎回選ぶ UI でよいか（「前回の共有先を既定にする」は Phase C）

## 完了条件

- [x] Phase A: スキーマ起動から、選んだアカウントの投稿フォームが本文入りで開き、
      dev1 への投稿が通る（2026-12-02、iOS シミュレータで E2E。Android は Manifest/
      MainActivity 実装 + assembleDebug 通過。エミュレータでの共有シート実操作は
      次の Android 検証タイミングで）
- [ ] Phase B（実施する場合）: iOS 共有シートから同じ流れが通り、TestFlight 実機で確認
- [ ] CLAUDE.repo.md にスキーマ仕様（パラメータ一覧）を記載

## AI 実装時間見積もり

Phase A: 1 セッション。Phase B: 1〜2 セッション（NSE と同時実施なら署名・レーン検証を共有）。
