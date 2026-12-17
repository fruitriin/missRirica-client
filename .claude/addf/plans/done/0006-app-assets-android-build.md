# Plan 0006: アプリアセットの差し替えと Android ビルドの実働確認

## 実装状況: 完了（2026-12-01。オーナー承認のもと SDK / JDK を導入し、Android もログイン→TL まで実証）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし

owner_feedback: 済

> 出典: Plan 0005 の番号衝突整理（2026-12-01）。重複起案した「クライアントの必須修正」案のうち、
> オーナーの必須要項リスト（正規の Plan 0005）に含まれない残件2つをここに分離した

## 関連 Plan

- [Plan 0005: Phase 2 — ストア規約対応・ログイン導線・マルチアカウント](0005-phase2-store-compliance-login-multiaccount.md) — 本体。本 Plan はその周辺残件で、順序の依存はない（どちらが先でもよい）
- [Plan 0002: Phase 1 — 土台の構築](0002-phase1-foundation.md) — Android ビルド未実施はここからの残件

## 目的

アプリの見た目（アイコン・スプラッシュ・表示名）を MissRirica のものにし、
Phase 1 で未実施のまま残った Android ビルドを実働確認する。

## 変更内容（項目）

### 項目1: アプリアイコン・スプラッシュ・表示名

- **対象**: `ios/App/App/Assets.xcassets`、`android/app/src/main/res`
- `@capacitor/assets` で各サイズを生成する（元画像は要オーナー確認: 1.x 流用か新調か）。
  生成手順を CLAUDE.repo.md に記録する

### 項目2: Android ビルドの実働確認

- **対象**: `android/`
- gradle ビルドを通し、エミュレータで起動 → dev インスタンスへログイン → TL 表示を確認する
- ビルドコマンドを CLAUDE.repo.md「テスト（ビルド・Lint）」に追記する

## 影響範囲

missRirica-client のネイティブアセットと CLAUDE.repo.md のみ。fork・シェル JS には触れない。

## テスト方針

iOS シミュレータ / Android エミュレータでアイコン・スプラッシュ・表示名を目視確認し、
Android はログイン→TL 表示まで一巡する。

## 破壊的変更の許容範囲

なし

## 要オーナー確認

- アイコン・スプラッシュの元画像（1.x 流用 or 新調。新調なら素材の出どころ）

## 完了条件

- [x] アイコン・スプラッシュ・表示名が MissRirica のものになっている <!-- human-judgment --> （1.x の 1024px アイコン流用。docs/images/phase2-app-icon.png）
- [x] Android ビルドが通り、エミュレータでログイン→TL 表示まで動く（Pixel 7 / Android 15 AVD。
  openjdk@21 + sdkmanager 導入、network_security_config 追加、adb reverse + エミュレータ内 hosts で
  dev1 に admin ログイン → ホーム TL 表示。docs/images/phase2-android-*.png）
- [x] CLAUDE.repo.md にアセット生成手順と Android ビルドコマンド・エミュレータ接続手順が記載されている

## AI 実装時間見積もり

1セッション以内（元画像が揃っていれば）
