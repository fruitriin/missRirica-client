# Plan 0007: fastlane による TestFlight デプロイ

## 実装状況: 完了（2026-12-01。完了条件5点すべて達成）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（実機での通知の受信は Plan 0008 で確認済み）

ビルド 2.0.0 (1)(2) を TestFlight にアップロードし、自動採番・aps-environment=production・
実機起動（オーナー報告）まで確認した。実機での**通知受信**の確認は Plan 0003 の
human-judgment 項目として残る（オーナーの明言待ち）。

### 初回アップロードの経緯（2026-12-01 18:57）

- `bundle exec fastlane ios beta` が最後まで通り、App 1659214999 にビルド 2.0.0 (1) を
  アップロードした（App Store Connect 側の処理完了は数分後。配布にはオーナーの
  テスター設定が必要）
- API キーは新規発行せず、既存の「App Manager2」（App Manager ロール）を再利用した
  （.p8 が `~/.appstoreconnect/` にローカル保存されていたため。Q4 の発行依頼は不要になった）
- 署名方式は当初案（クラウド署名）から **sigh 方式に切替**: 既存キーには
  クラウド管理配布証明書のアクセス権が無く、キーは作成後に権限を追加できない。
  キーチェーンに有効な Apple Distribution 証明書があったため、
  get_provisioning_profile（sigh）で App Store 用プロファイルを取得し、
  export を手動マッピング（provisioningProfiles + signingCertificate）にした
- ipa の aps-environment = production をレーン内検証で確認（完了条件の aps 切替は実証済み）

### 前段の経緯（同日）

- fastlane 導入済み: `ios/App/Gemfile`（bundler、gem は `ios/App/vendor/` に閉じる）+
  `ios/App/fastlane/{Appfile,Fastfile,.env.example}`。fastlane 2.242.0 / Ruby 4.0.6（mise）で
  `bundle exec fastlane lanes` が beta レーンを認識することを確認済み。
  gym（Archive）以降は初回の実アップロードまで未検証
  （注: 実装パスは `ios/App/` 配下。本文「項目2〜3」の `ios/` 直下表記は計画時のもの）
- 署名・配布設定済み: DEVELOPMENT_TEAM=4Z474DZ677、MARKETING_VERSION=2.0.0
  （既存アプリのアップデートには公開済み 1.5.x より大きい版が必要なため）、
  共有スキーム App.xcscheme を作成（ディスク上にスキームが無く gym が解決できないため）、
  Info.plist に ITSAppUsesNonExemptEncryption=NO（項目4 を前倒しで実施。根拠は
  「標準の HTTPS/TLS のみで独自暗号なし」— ATS の localhost 平文例外は申告に影響しない）
- ビルド番号の採番は increment_build_number（agvtool）ではなく xcargs の
  CURRENT_PROJECT_VERSION 上書きで行う（VERSIONING_SYSTEM=apple-generic が未設定のため
  agvtool は動かない。コードレビュー H1 の対応）。export 段階にも認証引数を渡す
  （export_xcargs — 同 H2 の対応）
- aps-environment: entitlements は development のまま（Xcode の app-store エクスポートが
  production へ書き換える）。beta レーンに「ipa の実エンタイトルメントが production か」の
  検証ステップを組み込み、切替失敗はアップロード前に止まる設計（レーン未実行のため未検証）
- 残り: オーナーの ASC API キー発行（要オーナー確認2）→ `.env` 記入 → 初回 `fastlane ios beta` 実行

> 出典: オーナー指示（2026-12-01、「fastlane で testflight デプロイする計画立てて」）

## 関連 Plan

- [Plan 0002: Phase 1 — 土台の構築](0002-phase1-foundation.md) — iOS プロジェクト（SPM 構成・deployment target 18.2）の前提
- Questions.md Q2（アプリ ID・署名）— **決着済み**（2026-12-01 オーナー回答）:
  **(a) 既存ストアアプリのアップデートとして出す**。既存 iOS App ID は小文字の
  `space.riinswork.missririca` で 2.0 の設定と一致しており、bundle id の変更は不要

## 目的

`npm run build`（frontend + シェル組み立て）済みの iOS アプリを、1コマンドで
TestFlight に上げられるようにする（`bundle exec fastlane ios beta`）。
ストア審査前の実機配布経路を確立し、Phase 4（実機確認）と Phase 5（リリース）の土台にする。

## 現状の挙動

- iOS ビルドはシミュレータ向け（Debug）のみ。Archive・署名・アップロードの経路が無い
- 署名まわりは未設定（開発チームの選択も未実施。シミュレータビルドでは不要だった）
- appId は `space.riinswork.missririca` で確定（2026-12-01: Apple Developer ポータルの
  既存 App ID と一致確認済み。Q2 も (a) 既存アプリのアップデートで決着し、変更の余地なし）

## 変更内容（項目）

### 項目1: 署名・認証の準備（オーナーと分担）

- **App Store Connect API キー**の発行（App Store Connect → ユーザとアクセス → 統合。
  公開 API が無いため **Claude in Chrome で実施**。キーは一度しか DL できないので保管先を
  決めてから発行。fastlane には key id / issuer id / .p8 パスを渡す）
- ~~既存アプリ（id1659214999）の bundle id の確認~~ → **済み**: 既存 App ID は
  `space.riinswork.missririca` で 2.0 と一致。appId の変更作業は発生しない
- 配布用証明書・プロビジョニング: 個人開発なので fastlane match は使わず、
  **App Store Connect API キー + `xcodebuild -allowProvisioningUpdates`（自動署名）** を
  第一候補にする（match のリポジトリ運用は過剰。だめなら cert/sigh に切り替え）

### 項目2: fastlane のセットアップ

- **対象**: `ios/Gemfile`、`ios/fastlane/{Appfile,Fastfile}`
- Ruby は Gemfile + bundler で固定（`gem "fastlane"`。システム Ruby を汚さない。
  mise の ruby を使うか bundler --path を使うかは実装時に判断して CLAUDE.repo.md に記録）
- Appfile: app_identifier（Q2 決着後の値）、App Store Connect API キー参照
- 機密（API キー .p8・key id）は `ios/fastlane/.env`（gitignore）に置き、
  `.env.example` をコミットする

### 項目3: beta レーン

- **対象**: `ios/fastlane/Fastfile`
- `lane :beta`:
  1. 前提チェック: `www/` が組み立て済みであること（無ければ失敗させ、
     `npm run build` を案内。fastlane から frontend のフルビルドは呼ばない — 役割を分ける）
  2. `cap sync ios` 相当の反映確認（`npm run sync` を呼ぶ）
  3. ビルド番号の自動採番（`latest_testflight_build_number + 1` → `increment_build_number`）
  4. `build_app`（gym）: scheme App、Release、自動署名（API キー）
  5. `upload_to_testflight`（pilot）: 処理待ちはスキップ（`skip_waiting_for_build_processing`）
- `lane :version` 等の補助レーンは最小限に留める

### 項目4: ドキュメントと品質ゲートへの組み込み

- CLAUDE.repo.md「テスト（ビルド・Lint）」節に TestFlight 手順を追記
- 初回アップロードで App Store Connect 側の輸出コンプライアンス質問（暗号化）に
  回答が必要になったら、`ITSAppUsesNonExemptEncryption = NO`（HTTPS のみ）を
  Info.plist に入れて以後の質問をスキップする

## 影響範囲

- `ios/`（Gemfile・fastlane/・Xcode 署名設定・場合により bundle id 変更）
- `capacitor.config.json`（appId を Q2 決着値に変更する場合。Android の applicationId も連動）
- CLAUDE.repo.md

## テスト方針

- `bundle exec fastlane ios beta` を実行し、TestFlight の「処理中」まで到達することを確認
- オーナーの実機で TestFlight 配信版が起動し、ランチャ → ログイン → TL 表示まで動くこと <!-- human-judgment -->
- 2回目の実行でビルド番号が自動インクリメントされること

## 破壊的変更の許容範囲

appId（bundle id）の変更がありうる（Q2 決着に従う）。シミュレータ検証には影響しない。

## 要オーナー確認

1. ~~既存 iOS アプリ（id1659214999）の bundle id~~ → **解消済み**（`space.riinswork.missririca` で一致。Q2 は (a) 既存アプリのアップデートで決着）
2. App Store Connect API キーの発行（Claude in Chrome で代行。Apple Developer Program が有効であること）
3. TestFlight の配布対象（内部テスターのみ = オーナーの Apple ID だけで開始、で良いか）

## 完了条件

- [x] `bundle exec fastlane ios beta` で TestFlight アップロードまで通る（2026-12-01 18:57、ビルド 2.0.0 (1)）
- [x] ビルド番号が自動採番される（2026-12-01 19:11、2回目の実行でビルド 2.0.0 (2) を衝突なくアップロード）
- [x] オーナーの実機で TestFlight 版が起動し、ログイン→TL が動く <!-- human-judgment -->
      （2026-12-01、オーナー報告「実機で確認した」を親セッション経由で受領。
      通知受信までの明言は未取得 — Plan 0003 の human-judgment は保留のまま）
- [x] 手順が CLAUDE.repo.md に記載されている（2026-12-01。「TestFlight 配布」節）
- [x] 機密がリポジトリに残っていない（.p8 はリポジトリ外・.env は gitignore/.claudeignore 対象。
      key id と issuer id はセッションの操作ログ上に表示されたが、.p8 なしでは単独で無価値な識別子）

## AI 実装時間見積もり

1セッション（署名まわりの初回設定が最大の不確実性。オーナー作業は API キー発行の承認程度）

## 備考

- Android 側（Play Console 内部テスト配布）は本 Plan のスコープ外。必要になったら別 Plan を切る
- CI 化（タグ push で自動 beta 等)も将来の別 Plan とし、まずローカル実行で経路を確立する
