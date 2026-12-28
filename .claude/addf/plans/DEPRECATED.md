# 完了済み Plan（ADR）の案内

対応が完了・本番稼働済みとなった Plan ファイルは、作業コンテキストの混乱を防ぐため [`done/`](done/) ディレクトリへ移動しています。
日々の実装・運用では古い Plan ではなく、**現行の正典ドキュメントおよび knowhow** を参照してください。

コードのコメントと現行の文書には、今のコードがなぜこうなっているかだけを書きます。日付・試行錯誤・「〜から切り替えた」といった経緯は `done/` の Plan に残し、コメントや文書から Plan の番号を引かないようにしています。
経緯をたどりたいときは、下の表から該当する Plan を開いてください。

## 残っている作業の行き先

移動した Plan に書かれていた残りの作業の扱いです（各 Plan の冒頭にも同じ内容を書いてあります）。挙げていない Plan に残りはありません。

| Plan | 残っている作業 | 行き先 |
|---|---|---|
| [0005](done/0005-phase2-store-compliance-login-multiaccount.md) | トークンが同じオリジンの localStorage に平文で集まる（Secure Storage への移行の検討） | **未定** |
| [0011](done/0011-per-account-notification-filters-and-reaction-emoji.md) | Android 実機での通知画像の確認 | **未定** |
| [0012](done/0012-share-link-and-action-sheet.md) | Phase C（共有先の既定を覚える） | **未定** |
| [0013](done/0013-sentry-error-monitoring.md) | スタックの見せ方（URL の統一・in-app の範囲など） | [Plan 0015](done/0015-sentry-stack-customization.md) |
| [0017](done/0017-self-hosted-live-update.md) | 項目 6（Plan 0010 の書き直し） | [Plan 0010](0010-variant-telemetry-and-update-tickets.md) |
| [0022](done/0022-ota-delta-and-delivery-redesign.md) | 安定したチャンク名（STABLE_CHUNKS）の全 variant への展開 | [Plan 0023](done/0023-squash-ririca-feature-branches.md) |

## 完了済み Plan と現行の参照先

| Plan | 概要 | 現行の正典・knowhow |
|---|---|---|
| [0001](done/0001-phase0-cross-origin-spike.md) | クロスオリジン接続スパイク | [misskey-standalone-frontend.md](../knowhow/misskey-standalone-frontend.md), [docs/ririca-diff-spec.md](../../../docs/ririca-diff-spec.md) |
| [0002](done/0002-phase1-foundation.md) | 機能ブランチ・統合スクリプト・Capacitor シェル基盤 | [README.md](../../../README.md), [CLAUDE.repo.md](../../../CLAUDE.repo.md), [capacitor-7-xcode27-pitfalls.md](../knowhow/capacitor-7-xcode27-pitfalls.md) |
| [0003](done/0003-push-notification-design.md) | WebPush→FCM 中継（Workers） | [webpush-fcm-relay.md](../knowhow/webpush-fcm-relay.md), `relay/` |
| [0005](done/0005-phase2-store-compliance-login-multiaccount.md) | ストア規約対応・ログイン導線・マルチアカウント | [docs/ririca-diff-spec.md](../../../docs/ririca-diff-spec.md), `src/shell/` |
| [0006](done/0006-app-assets-android-build.md) | アプリアセット・Android ビルド | [CLAUDE.repo.md](../../../CLAUDE.repo.md), [android-emulator-adb-operations.md](../knowhow/android-emulator-adb-operations.md) |
| [0007](done/0007-fastlane-testflight.md) | fastlane による TestFlight 配布 | [fastlane-testflight-ios-distribution.md](../knowhow/fastlane-testflight-ios-distribution.md), [CLAUDE.repo.md](../../../CLAUDE.repo.md) |
| [0008](done/0008-native-session-login.md) | パスワードログイン（ネイティブセッション） | [webpush-fcm-relay.md](../knowhow/webpush-fcm-relay.md), `script/dev-login.mjs` |
| [0009](done/0009-multi-frontend-variants.md) | マルチ frontend variant 同梱・切替 | [add-frontend-variant スキル](../../skills/add-frontend-variant/SKILL.md), `script/flavors.json`, `script/variant-rules.json` |
| [0011](done/0011-per-account-notification-filters-and-reaction-emoji.md) | アカウント別通知フィルタ・文面スタイル・絵文字・iOS NSE | [webpush-fcm-relay.md](../knowhow/webpush-fcm-relay.md), [push-delivery-debugging-and-sentry.md](../knowhow/push-delivery-debugging-and-sentry.md) |
| [0012](done/0012-share-link-and-action-sheet.md) | URL スキーマ・ShareExtension・画像/動画共有 | [CLAUDE.repo.md](../../../CLAUDE.repo.md), [capacitor-7-xcode27-pitfalls.md](../knowhow/capacitor-7-xcode27-pitfalls.md) |
| [0013](done/0013-sentry-error-monitoring.md) | Sentry 監視・ソースマップ・3本指診断 | [CLAUDE.repo.md](../../../CLAUDE.repo.md), [push-delivery-debugging-and-sentry.md](../knowhow/push-delivery-debugging-and-sentry.md) |
| [0014](done/0014-store-release-preparation.md) | 本番配布準備（プライバシーマニフェスト・Capacitor 9 等） | [CLAUDE.repo.md](../../../CLAUDE.repo.md), [docs/store-listing.md](../../../docs/store-listing.md), [play-console-large-aab-upload.md](../knowhow/play-console-large-aab-upload.md) |
| [0017](done/0017-self-hosted-live-update.md) | 自前ライブアップデート（Capacitor Updater + Workers/R2/KV） | [capacitor-updater-self-hosted.md](../knowhow/capacitor-updater-self-hosted.md), [CLAUDE.repo.md](../../../CLAUDE.repo.md) |
| [0019](done/0019-first-login-fork-via-ota.md) | 初回ログインでの OTA fork 判定（署名付き規則） | [capacitor-updater-self-hosted.md](../knowhow/capacitor-updater-self-hosted.md), [CLAUDE.repo.md](../../../CLAUDE.repo.md) |
| [0020](done/0020-codebase-optimization.md) | 非 Misskey コード最適化・カスタムドメイン移行 | [CLAUDE.repo.md](../../../CLAUDE.repo.md), [capacitor-updater-self-hosted.md](../knowhow/capacitor-updater-self-hosted.md) |
| [0022](done/0022-ota-delta-and-delivery-redesign.md) | OTA 差分最小化・言語別配信 | [capacitor-updater-self-hosted.md](../knowhow/capacitor-updater-self-hosted.md), `updater/`, `src/shell/lang-delivery.js` |
