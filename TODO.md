# TODO

`.claude/addf/plans/` の完了状態・優先度をトラックする。
`.claude/addf/plans/` と TODO が一致しなければ TODO を編集する。

## 現在のフェーズ: Phase 5 運用中（2.0.x ストア配布・OTA 稼働中）

完了済み・本番稼働済みの Plan は `.claude/addf/plans/done/` へ移動済み（現行の参照先は [DEPRECATED.md](.claude/addf/plans/DEPRECATED.md)）。

## バックログ

| 優先度 | Phase | 計画ファイル | 状態 |
|---|---|---|---|
| 高 | 5 | [0016-store-feeling-screenshots-and-marketing.md](.claude/addf/plans/0016-store-feeling-screenshots-and-marketing.md) | 着手（2026-12-03。サブプロジェクト marketing/ を作成。残: 撮り直し・加工・フィーチャー グラフィック・掲載後の追跡） |
| 高 | - | [0010-variant-telemetry-and-update-tickets.md](.claude/addf/plans/0010-variant-telemetry-and-update-tickets.md) | 本番稼働中（2026-12-19 から毎日 13:00 にスケジュールタスクが `/variant-watch` を依頼し、版の不一致の作り直し・新しい fork の追加・OTA の production まで完走している。残る完了条件は「対話のセッションと同時に動いたときに鍵でぶつからない」の 1 つ） |
| 中 | - | [0026-android-ota-cache-pruning.md](.claude/addf/plans/0026-android-ota-cache-pruning.md) | 実装済み・ストア未配信（ブランチ release/2.0.7。案 A〔ネイティブの patch で、どの版も参照しない控えを消す〕・猶予 14 日。2.0.7 で配る） |
| 中 | - | [0027-ios-chat-room-notification-grouping.md](.claude/addf/plans/0027-ios-chat-room-notification-grouping.md) | 未着手（2026-12-20 起案。2.0.7 に入れるかを先に決める。iOS でチャットルームの通知が送り主との 1 対 1 の会話として扱われる件。オーナー判断で 2.0.7 に混ぜる〔ストアの更新と実機の確かめが要る〕。要オーナー確認 3 点） |
| 中 | - | [0028-ota-partial-variant-publish.md](.claude/addf/plans/0028-ota-partial-variant-publish.md) | 実装済み・本番未投入（2026-12-28。差分の配信〔`--reuse-previous --only`〕と Sentry の Debug ID。残: updater のデプロイ → frontends/ に Debug ID を入れて全量の配信 1 回 → 差分の配信の本番の確かめ・variant-watch の `publishMode` を `partial` に） |
| 中 | - | [0004-addf-upstream-contributions.md](.claude/addf/plans/0004-addf-upstream-contributions.md) | 未着手（ADDF 本体への contribution 3件） |
| 中 | - | [0018-cluckey-variant.md](.claude/addf/plans/0018-cluckey-variant.md) | 配信済み・実機確認待ち（古いログインの入口〔1127f4985c〕と Cluckey の variant〔fc82916eb1〕は 12-20 以降の OTA で配信済み。残: 実機でのログイン・通知の確認。要オーナー確認: 作り直しの頻度） |

### ストアの版 2.0.7 に入れるもの（Plan の外も含む）

- Plan 0026（ブランチ release/2.0.7）
- iOS のクラッシュ 2 種の修正（ブランチ fix/ios-crash-2z-81、4d87379854。MISSRIRICA-2Z〔確認の表示を出したまま裏に回ると落ちる〕・81〔要素の全画面で落ちる〕。Capacitor の patch と isElementFullscreenEnabled = false。iPhone の実機で再現手順を確かめてから入れる）
- Plan 0027（入れるかはオーナー判断）

### 次のシェルの OTA（2.0.6+ota.6）に入れるもの

- 3 本指の診断の表示に「Riricaメニューに戻る」（ブランチ shell-next、82ff221f29）。2.0 へのマージは配信の直前（先に入れると variant-watch がシェルの更新で止まる）

### Plan の外で残っていること

- variant-watch の確認待ち（2026-12-28）: azkey（土台のタグを選び直す）・nala（作った版 2026.12.0 とサーバーの 2026.12.1 が違う）・sylph（止める項目 7 件。見送りの案）
- rhythmisskey.games（本家 2024.11.0）の variant を足すか（MISSRIRICA-8N・27。オーナー判断）
- Sentry の 12-16 より前からの未解決 40 件ほどの仕分け（2K の SIGABRT 24 回・4E の Fragment・45 の PERMISSION_DENIED など）
- シミュレータ・開発のビルドのネイティブのクラッシュが Sentry に届く（JS の isDevEvent を通らない。MISSRIRICA-8R）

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
| - | [0023-squash-ririca-feature-branches.md](.claude/addf/plans/done/0023-squash-ririca-feature-branches.md) | 完了（2026-12-18。`ririca/*` を 14 本に・41 variant 作り直し。2.0.6 と OTA で配信） |
| - | [0024-shell-and-variant-versioning.md](.claude/addf/plans/done/0024-shell-and-variant-versioning.md) | 完了（2026-12-19。版名 `<ストアの版>+ota.<n>.<m>`。2.0.6 で公開、`2.0.6+ota.0.2` 配信中） |
| - | [0025-notice-frequency.md](.claude/addf/plans/done/0025-notice-frequency.md) | 完了（2026-12-19。2.0.6 に同梱、古い版へ最後の OTA） |
| 4 | [0015-sentry-stack-customization.md](.claude/addf/plans/done/0015-sentry-stack-customization.md) | 実装済み・本番稼働中（タグ layer・network_endpoint・breadcrumb を伏せる・Sentry 側のスタックのルール） |
| 4 | [0022-ota-delta-and-delivery-redesign.md](.claude/addf/plans/done/0022-ota-delta-and-delivery-redesign.md) | 実装済み・本番稼働中（安定チャンク名・言語別配信。項目 3 は現状維持クローズ） |
