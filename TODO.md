# TODO

`.claude/addf/plans/` の完了状態・優先度をトラックする。
`.claude/addf/plans/` と TODO が一致しなければ TODO を編集する。

## 現在のフェーズ: Phase 5 運用中（2.0.x ストア配布・OTA 稼働中）

完了済み・本番稼働済みの Plan は `.claude/addf/plans/done/` へ移動済み（現行の参照先は [DEPRECATED.md](.claude/addf/plans/DEPRECATED.md)）。

## バックログ

| 優先度 | Phase | 計画ファイル | 状態 |
|---|---|---|---|
| 高 | 5 | [0016-store-feeling-screenshots-and-marketing.md](.claude/addf/plans/0016-store-feeling-screenshots-and-marketing.md) | 着手（2026-12-03。サブプロジェクト marketing/ を作成。残: 撮り直し・加工・フィーチャー グラフィック・掲載後の追跡） |
| 高 | - | [0025-notice-frequency.md](.claude/addf/plans/0025-notice-frequency.md) | 未着手（2026-12-18 起案・方針確認済み。ストアの更新のお知らせを起動のたびに 1 回、報告先の案内を起動単位で 20 回に 1 回。最新の版への OTA と、2.0.2・2.0.3 への最後の 1 回の OTA） |
| 中 | - | [0024-shell-and-variant-versioning.md](.claude/addf/plans/0024-shell-and-variant-versioning.md) | 未着手・要オーナー確認（2026-12-18 起案。版名を `<ストアの版>+ota.<n>.<m>`（n=シェルの更新・m=フォーク・バージョンの更新）にし、m だけの更新では「アプリを更新しました」と案内しない。更新ログも分ける。確認: シェルの版の見せ方・画面の更新の案内・画面の更新ログの作り方） |
| 中 | - | [0023-squash-ririca-feature-branches.md](.claude/addf/plans/0023-squash-ririca-feature-branches.md) | 未着手・要オーナー確認（2026-12-18 起案。`ririca/*` 26 コミットを機能ごとの 14 本にまとめ、次の全 variant の作り直しで rerere を取り直す。確認: 着手の時期・まとめ方・force push） |
| 中 | - | [0010-variant-telemetry-and-update-tickets.md](.claude/addf/plans/0010-variant-telemetry-and-update-tickets.md) | 未着手・要オーナー確認（2026-12-18 書き直し。Sentry の版の不一致を毎日拾い、variant の作り直し・新しい fork の追加・確かめ・OTA の production まで無人で完走させる。最初に完走の障害〔入口 1 本・入力待ちなし・preflight・鍵・段ごとの再開〕を取り除く。前提: Plan 0024。確認: 時刻・作業場所・Slack・2.0 の push・許可のルール） |
| 中 | - | [0004-addf-upstream-contributions.md](.claude/addf/plans/0004-addf-upstream-contributions.md) | 未着手（ADDF 本体への contribution 3件） |
| 低 | - | [0015-sentry-stack-customization.md](.claude/addf/plans/0015-sentry-stack-customization.md) | まだ着手しない（2026-12-03 起案。URL の統一・in-app の範囲・まとめ方・送る前の加工の残り） |
| 低 | - | [0018-cluckey-variant.md](.claude/addf/plans/0018-cluckey-variant.md) | 保留（2026-12-04 起案。Cluckey〔mkkey.net、Calckey 系・Misskey 13 相当〕への対応。オーナー判断で対応しない。Sentry に Cluckey 由来の失敗が溜まってきたら見直す） |

オーナーリクエスト:
タスクが無くなったら以下に取り組んでください
- docs/ririca-diff-spec.md の精度向上（U2〜U6 の現 develop 照合）

---

## アーカイブ（`.claude/addf/plans/done/`）

| Phase | 計画ファイル | 状態 |
|---|---|---|
| 0 | [0001-phase0-cross-origin-spike.md](.claude/addf/plans/done/0001-phase0-cross-origin-spike.md) | 完了（**Go 判定**。Q1 は回答済み: fork 機能ブランチとして保持（b）） |
| 1 | [0002-phase1-foundation.md](.claude/addf/plans/done/0002-phase1-foundation.md) | 完了（2026-12-01。機能ブランチ2本・統合スクリプト実働・Capacitor シェルでログイン→TL 実証） |
| 2 | [0005-phase2-store-compliance-login-multiaccount.md](.claude/addf/plans/done/0005-phase2-store-compliance-login-multiaccount.md) | 完了（2026-12-01。必須要項6点を実装・E2E 済み） |
| 2 | [0006-app-assets-android-build.md](.claude/addf/plans/done/0006-app-assets-android-build.md) | 完了（2026-12-01。アセット差し替えと Android ログイン→TL 実証） |
| 4-5 | [0007-fastlane-testflight.md](.claude/addf/plans/done/0007-fastlane-testflight.md) | 完了（2026-12-01。TestFlight アップロード・自動採番・実機起動確認） |
| 3 | [0008-native-session-login.md](.claude/addf/plans/done/0008-native-session-login.md) | 完了（2026-12-01。パスワードログインでネイティブトークン取得・push 購読を成立） |
| 3 | [0003-push-notification-design.md](.claude/addf/plans/done/0003-push-notification-design.md) | 完了（2026-12-01。WebPush→FCM 中継・Android E2E・iOS 実機配送まで実証） |
| 3 | [0009-multi-frontend-variants.md](.claude/addf/plans/done/0009-multi-frontend-variants.md) | 実装済み・本番稼働中（マルチ frontend variant 統合・自動判定・手動選択 UI 稼働中） |
| 3 | [0011-per-account-notification-filters-and-reaction-emoji.md](.claude/addf/plans/done/0011-per-account-notification-filters-and-reaction-emoji.md) | 実装済み・本番稼働中（フィルタ・文面スタイル・絵文字/添付画像・iOS NSE） |
| 3 | [0012-share-link-and-action-sheet.md](.claude/addf/plans/done/0012-share-link-and-action-sheet.md) | 実装済み・本番稼働中（URL スキーマ・ShareExtension・画像/動画共有。Phase C のみ未着手） |
| 4 | [0013-sentry-error-monitoring.md](.claude/addf/plans/done/0013-sentry-error-monitoring.md) | 実装済み・本番稼働中（Sentry SDK・ソースマップ・3本指診断・MCP/CLI） |
| 5 | [0014-store-release-preparation.md](.claude/addf/plans/done/0014-store-release-preparation.md) | 実装済み・2.0.x 公開中（プライバシーマニフェスト・ポリシー・Capacitor 9・App Store / Play 配布中） |
| 4 | [0017-self-hosted-live-update.md](.claude/addf/plans/done/0017-self-hosted-live-update.md) | 実装済み・本番稼働中（自前 OTA 更新サーバー・配信スクリプト・シェル組み込み） |
| 4 | [0019-first-login-fork-via-ota.md](.claude/addf/plans/done/0019-first-login-fork-via-ota.md) | 実装済み・本番稼働中（署名付き variantRules・初回ログイン時 OTA 取得） |
| 4 | [0020-codebase-optimization.md](.claude/addf/plans/done/0020-codebase-optimization.md) | 実装済み・本番稼働中（Phase 1〜5・Workers 3 本デプロイ・カスタムドメイン移行） |
| 4 | [0022-ota-delta-and-delivery-redesign.md](.claude/addf/plans/done/0022-ota-delta-and-delivery-redesign.md) | 実装済み・本番稼働中（安定チャンク名・言語別配信。項目 3 は現状維持クローズ） |
