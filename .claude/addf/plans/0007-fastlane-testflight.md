# Plan 0007: fastlane による TestFlight デプロイ

## 実装状況: 未着手

owner_feedback: 待ち
feedback_ask: 既存 iOS アプリ（id1659214999）の bundle id の確認と、App Store Connect API キーの発行可否（Q2 と連動）
feedback_since: 2026-12-01

> 出典: オーナー指示（2026-12-01、「fastlane で testflight デプロイする計画立てて」）

## 関連 Plan

- [Plan 0002: Phase 1 — 土台の構築](0002-phase1-foundation.md) — iOS プロジェクト（SPM 構成・deployment target 18.2）の前提
- Questions.md Q2（アプリ ID・署名）— **本 Plan の着手前に要決着**。既存ストアアプリの
  アップデートとして出すなら、既存の bundle id・App ID に合わせる必要がある

## 目的

`npm run build`（frontend + シェル組み立て）済みの iOS アプリを、1コマンドで
TestFlight に上げられるようにする（`bundle exec fastlane ios beta`）。
ストア審査前の実機配布経路を確立し、Phase 4（実機確認）と Phase 5（リリース）の土台にする。

## 現状の挙動

- iOS ビルドはシミュレータ向け（Debug）のみ。Archive・署名・アップロードの経路が無い
- 署名まわりは未設定（開発チームの選択も未実施。シミュレータビルドでは不要だった）
- appId は暫定 `space.riinswork.missririca`。**既存 iOS アプリ（id1659214999）の bundle id が
  これと一致するかは未確認**（1.x Android は小文字 `space.riinswork.missririca` と確認済み。
  iOS は Firebase の旧登録が大文字 R だが、Firebase 登録と実 bundle id は食い違う例を
  Android で確認済みなので、App Store Connect で実物を確認するのが正）

## 変更内容（項目）

### 項目1: 署名・認証の準備（オーナーと分担）

- **App Store Connect API キー**の発行（App Store Connect → ユーザとアクセス → 統合。
  公開 API が無いため **Claude in Chrome で実施**。キーは一度しか DL できないので保管先を
  決めてから発行。fastlane には key id / issuer id / .p8 パスを渡す）
- 既存アプリ（id1659214999）の bundle id を App Store Connect で確認し、
  2.0 の appId（capacitor.config.json / Xcode）をそれに合わせる（Q2 の決着）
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

1. 既存 iOS アプリ（id1659214999）の bundle id（App Store Connect で確認 — Claude in Chrome で代行可能）
2. App Store Connect API キーの発行（Claude in Chrome で代行。Apple Developer Program が有効であること）
3. TestFlight の配布対象（内部テスターのみ = オーナーの Apple ID だけで開始、で良いか）

## 完了条件

- [ ] `bundle exec fastlane ios beta` で TestFlight アップロードまで通る
- [ ] ビルド番号が自動採番される（2回目の実行で衝突しない）
- [ ] オーナーの実機で TestFlight 版が起動し、ログイン→TL が動く <!-- human-judgment -->
- [ ] 手順が CLAUDE.repo.md に記載されている
- [ ] 機密（.p8・key id）がリポジトリ・チャットに残っていない

## AI 実装時間見積もり

1セッション（署名まわりの初回設定が最大の不確実性。オーナー作業は API キー発行の承認程度）

## 備考

- Android 側（Play Console 内部テスト配布）は本 Plan のスコープ外。必要になったら別 Plan を切る
- CI 化（タグ push で自動 beta 等)も将来の別 Plan とし、まずローカル実行で経路を確立する
