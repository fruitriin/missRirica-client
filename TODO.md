# TODO

`.claude/addf/plans/` の完了状態・優先度をトラックする。
`.claude/addf/plans/` と TODO が一致しなければ TODO を編集する。

## 現在のフェーズ: Phase 2（コア: ストア規約対応・ログイン導線・マルチアカウント）

## バックログ

| 優先度 | Phase | 計画ファイル | 状態 |
|---|---|---|---|
| 高 | 2 | [0005-phase2-store-compliance-login-multiaccount.md](.claude/addf/plans/0005-phase2-store-compliance-login-multiaccount.md) | 未着手（オーナーの必須要項リスト6項目。項目A-2 のみ要オーナー回答、他は着手可能） |
| 高 | 3 | [0008-native-session-login.md](.claude/addf/plans/0008-native-session-login.md) | 実装済み（2026-12-01。パスワードログイン + CapacitorHttp でネイティブトークン取得、シミュレータで sw/register 成功まで E2E。残り: 実機の通知受信（human-judgment）と項目3 の UI 並びのオーナー確認） |
| 中 | 3 | [0003-push-notification-design.md](.claude/addf/plans/0003-push-notification-design.md) | 計画済み（FCM 中心の中継構成に再設計 2026-12-01。ホスティング先など要オーナー確認4点あり） |
| 中 | - | [0009-multi-frontend-variants.md](.claude/addf/plans/0009-multi-frontend-variants.md) | 計画済み（2026-12-01 起案。upstream 主要版 / misskey-io / MISTEMS の3系統同梱と接続ごとの切り替え。要オーナー確認4点（MISTEMS の取得元ほか）あり、着手は確認後） |
| 中 | - | [0004-addf-upstream-contributions.md](.claude/addf/plans/0004-addf-upstream-contributions.md) | 未着手（Plan 0001 品質ゲートからの切り出し。ADDF 本体への contribution 3件（項目3 は Plan 0002 品質ゲートで追記）） |

オーナーリクエスト:
タスクが無くなったら以下に取り組んでください
- docs/ririca-diff-spec.md の精度向上（U2〜U6 の現 develop 照合）

---

## アーカイブ

| Phase | 計画ファイル | 状態 |
|---|---|---|
| 0 | [0001-phase0-cross-origin-spike.md](.claude/addf/plans/0001-phase0-cross-origin-spike.md) | 完了（**Go 判定**。Q1 は回答済み: fork 機能ブランチとして保持（b）） |
| 1 | [0002-phase1-foundation.md](.claude/addf/plans/0002-phase1-foundation.md) | 完了（2026-12-01。機能ブランチ2本・統合スクリプト実働・Capacitor シェルでログイン→TL 実証） |
| 2 | [0005-phase2-store-compliance-login-multiaccount.md](.claude/addf/plans/0005-phase2-store-compliance-login-multiaccount.md) | 完了（2026-12-01。必須要項6点を実装・E2E 済み。今後の課題は Plan 末尾） |
| 2 | [0006-app-assets-android-build.md](.claude/addf/plans/0006-app-assets-android-build.md) | 完了（2026-12-01。アセット差し替えと Android ログイン→TL 実証） |
| 4-5 | [0007-fastlane-testflight.md](.claude/addf/plans/0007-fastlane-testflight.md) | 完了（2026-12-01。TestFlight にビルド 2.0.0 (1)(2) アップロード・自動採番・実機起動確認。実機の通知受信は Plan 0003 の human-judgment として残存、Questions.md Q4 に配布対象の確認あり） |
