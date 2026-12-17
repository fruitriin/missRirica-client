# Plan 0014: 本番配布（App Store / Google Play）の準備

## 実装状況: 実装中（2026-12-02 着手）— プライバシーマニフェスト・ポリシー同梱・デフォルトブランチ切替・Capacitor 9 への更新（targetSdk 37）まで完了。残: ポリシー公開（push）、審査アカウント、掲載情報、AAB と R8 の確認

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（2.0.x を App Store・Google Play で公開済み。R8 はリリース版で確認済み）

> 出典: オーナー指示（2026-12-02、「本番配布用の準備したい」）。チェックリストへのオーナー回答:
> Capacitor は 8 と 9 を比較検討、プライバシーマニフェストとプライバシーポリシー表示は実施、
> 審査用デモアカウントは 1.x のものが残っているかも、説明文・スクリーンショットは作り直し、
> その他必要なことは実施、デフォルトブランチ切替 OK、TestFlight は現テスターで OK

## 前提（2026-12-02 裏取り）

- Google Play: 2026-08-31 以降、新規アプリとアップデートは targetSdk 36（Android 16）以上が必須。
  2.0 は targetSdk 35 のため、このままでは提出できない
- App Store Connect: 2026-04-28 以降、Xcode 26 / iOS 26 SDK 以上でのビルドが必須。
  2.0 は Xcode 27.1 でビルドしており満たしている
- iOS は既存アプリ（id1659214999）のアップデートとして出す（Q2 回答済み）。
  Android も既存のパッケージ `space.riinswork.missririca`（1.x は 2024-09 に対象 API 未達で削除済み）

## 項目

### 1. Capacitor の更新（8 か 9）と targetSdk 36
- 比較の結果（2026-12-02 調査。npm・公式移行ガイド・GitHub で確認）:
  - 8: 8.6.3（2026-11-25）。targetSdk/compileSdk 36・minSdk 24・AGP 8.13・Gradle 8.14・JDK 21・
    iOS 15+・Xcode 26+。公式ポリシー上 Maintenance（2027-05-30 まで）
  - 9: 9.0.0（2026-11-30 正式版、パッチ未発行）。targetSdk 37・minSdk 26・AGP 9・Gradle 9・
    iOS 16+・Xcode 27+。iOS の起動点が SwiftUI に変わり、URL 受け取りは App.swift へ移る
    （このアプリの独自 ViewController と SceneDelegate の URL 処理に直撃）。Android は release で R8 既定有効
  - プラグイン: 8 は全プラグインに正式対応版あり（firebase/messaging 8.7.0、action-sheet 8.1.1、
    app 8.1.2、@sentry/capacitor 4.6.0）。9 は @sentry/capacitor が公式未対応（draft PR 段階）、
    capacitor-firebase 9.0.0 は未公開（v8 で動く旨のメンテナ発言あり）
  - 推奨: いまは 8（8.6.3）へ上げて Play 要件（targetSdk 36）を満たし、9 は Sentry と
    capacitor-firebase の対応を待って 2027 年前半に別 Plan で行う
- 更新後に iOS / Android の実機で、ログイン→TL・通知・共有シート・Sentry を確認する
- **結果（2026-12-03）**: オーナー判断で 9 を採用（2 系は未リリースのため）。7→8→9 の 2 段で移行し 2.0 へマージ。
  iOS は SwiftUI 起動に合わせて App.swift で WebView の位置（下だけ ignoresSafeArea）と帯（ThemeBand）を持たせ、
  Android は SystemBars の insetsHandling を disable にして MainActivity でセーフエリアを処理。
  実機で TL・セーフエリア・帯・共有シート・画像付き通知・Sentry を確認済み。R8（リリース版）は未確認

### 2. プライバシー
- [x] プライバシーマニフェスト（本体・共有シート拡張・通知サービス拡張）
- [ ] プライバシーポリシーの更新（Sentry・通知の中継・FCM トークン）と、アプリ内からの表示
- [ ] App Store のプライバシー表示・Play のデータ セーフティの回答案

### 3. 審査対応
- [ ] 審査用デモアカウントと審査メモ（1.x のものを App Store Connect で確認して流用）
- [ ] 年齢区分・コンテンツのレーティングの見直し
- [ ] ユーザー生成コンテンツの規約対応（通報・ブロック・ミュート）を 2.0 で再確認

### 4. 掲載情報
- [ ] 説明文の作り直し（iOS / Android）
- [ ] スクリーンショットの作り直し（各サイズ）、Play のフィーチャー グラフィック

### 5. Android の提出物
- [ ] AAB（`bundleRelease`）の用意とサイズ上限の確認
- [ ] アップロード鍵（2026-12-04 12:11 有効化）で署名して内部テストへ

### 6. 運用の備え
- [ ] relay のレート制限・監視・無料枠の確認
- [ ] Sentry の release / environment の付け方（TestFlight と本番の区別）

## 完了条件

- [ ] iOS: App Store に審査提出できる状態（ビルド・掲載情報・プライバシー表示・審査メモ）
- [ ] Android: Play の内部テストに AAB を出せる状態（targetSdk 36・データ セーフティ・掲載情報）

## AI 実装時間見積もり

Capacitor 更新と検証で 1〜2 セッション、残りの書類・掲載情報で 1 セッション
（スクリーンショットの撮影とストア側の入力はオーナー操作を含む）。
