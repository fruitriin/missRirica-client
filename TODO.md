# TODO

`.claude/addf/plans/` の完了状態・優先度をトラックする。
`.claude/addf/plans/` と TODO が一致しなければ TODO を編集する。

## 現在のフェーズ: Phase 2（コア: ストア規約対応・ログイン導線・マルチアカウント）

## バックログ

| 優先度 | Phase | 計画ファイル | 状態 |
|---|---|---|---|
| 高 | 2 | [0005-phase2-store-compliance-login-multiaccount.md](.claude/addf/plans/0005-phase2-store-compliance-login-multiaccount.md) | 未着手（オーナーの必須要項リスト6項目。項目A-2 のみ要オーナー回答、他は着手可能） |
| 中 | 3 | [0003-push-notification-design.md](.claude/addf/plans/0003-push-notification-design.md) | 計画済み（FCM 中心の中継構成に再設計 2026-12-01。ホスティング先など要オーナー確認4点あり） |
| 中 | 4-5 | [0007-fastlane-testflight.md](.claude/addf/plans/0007-fastlane-testflight.md) | 初回アップロード成功（2026-12-01、ビルド 2.0.0 (1)）。残り: 2回目実行の採番検証と、オーナーの実機確認（テスター追加 → 起動・通知受信。Questions.md Q4）。確認が取れたら Plan 0003 の human-judgment 項目も更新する |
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
