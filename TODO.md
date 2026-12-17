# TODO

`.claude/addf/plans/` の完了状態・優先度をトラックする。
`.claude/addf/plans/` と TODO が一致しなければ TODO を編集する。

## 現在のフェーズ: Phase 3〜5（通知・共有・配布の仕上げ。Phase 2 は完了）

## バックログ

| 優先度 | Phase | 計画ファイル | 状態 |
|---|---|---|---|
| 最高 | - | [0020-codebase-optimization.md](.claude/addf/plans/0020-codebase-optimization.md) | 実装・デプロイ完了（2026-12-09。Phase 1〜5 実装・Opus レビュー反映・`ririca.riinswork.space` / `ririca-cdn.riinswork.space` 移行＆Workers 3 本デプロイ・不要キャッシュ 19.4 GB 削除まで完了。残: 実機確認・OTA 配信・2.0.4 提出） |
| 最高 | 5 | [0014-store-release-preparation.md](.claude/addf/plans/0014-store-release-preparation.md) | 実装中（2026-12-03。プライバシーマニフェスト・ポリシー同梱と公開・Capacitor 9（targetSdk 37）・ストア文面の下書き済み。残: 審査アカウントとメモ、スクリーンショット、ストア入力、AAB の内部テスト提出、R8 の実機確認） |
| 最高 | 5 | [0016-store-feeling-screenshots-and-marketing.md](.claude/addf/plans/0016-store-feeling-screenshots-and-marketing.md) | 着手（2026-12-03。サブプロジェクト marketing/ を作成。残: 撮り直し（misskey-dev の表示バージョン・dev2 でマルチサーバー）、加工 v1、フィーチャー グラフィック、掲載後の追跡） |
| 高 | - | [0017-self-hosted-live-update.md](.claude/addf/plans/0017-self-hosted-live-update.md) | 実装済み・マージ待ち（2026-12-04。ブランチ feat/live-update。更新サーバー・配信スクリプト・シェルの組み込み・variant の判定の表のデータ化を iOS シミュレータで確認。残: Cloudflare のデプロイと本番の鍵（オーナー確認）、Android と実機の確認、項目 6） |
| 高 | - | [0011-per-account-notification-filters-and-reaction-emoji.md](.claude/addf/plans/0011-per-account-notification-filters-and-reaction-emoji.md) | ほぼ完了（2026-12-02。フィルタ・文面スタイル・絵文字/添付画像・iOS NSE（通信通知でアバター表示）まで実装し、iOS 実機で確認。TestFlight ビルド 14 に収録。残: ビルド 14 での実機確認、Android 実機での通知画像確認） |
| 高 | - | [0013-sentry-error-monitoring.md](.claude/addf/plans/0013-sentry-error-monitoring.md) | 大部分実装済み（2026-12-03。オプトインのエラー報告・バージョン不一致と起動エラーの報告・全イベントのタグ・MCP/CLI 導入まで。残: variant のソースマップを Sentry へ、3本指診断のドキュメント化、ネイティブクラッシュの確認） |
| 中 | - | [0012-share-link-and-action-sheet.md](.claude/addf/plans/0012-share-link-and-action-sheet.md) | Phase A+B+画像+動画+配布対応まで実装済み（2026-12-03。iOS・Android とも実機の共有シートで確認。動画はネイティブでアップロードし、上限超えは予想サイズを見せて圧縮。残: Phase C） |
| 中 | - | [0009-multi-frontend-variants.md](.claude/addf/plans/0009-multi-frontend-variants.md) | 大部分実装済み（2026-12-02。12 variant の統合・ビルド・同梱と /api/meta による自動判定まで稼働。残: variant の手動上書き UI、variant ごとの起動確認マトリクス） |
| 中 | - | [0010-variant-telemetry-and-update-tickets.md](.claude/addf/plans/0010-variant-telemetry-and-update-tickets.md) | 要書き直し（2026-12-03。不一致報告の収集は Sentry（Plan 0013、server_version ごとの issue）で置き換え済み。残る「同梱更新チケットの週次自動起票」だけに計画を書き直す） |
| 高 | - | [0019-first-login-fork-via-ota.md](.claude/addf/plans/0019-first-login-fork-via-ota.md) | 実装済み・OTA 待ち（2026-12-06。署名付きの規則・早めの /check・取得の順番待ち・進み具合の表示。iOS シミュレータで確認。残: OTA で配ったあとの本番での確認） |
| 高 | - | （Plan なし。前提の Plan 0019 は実装済み） | 実装済み・2.0.4 で出す（2026-12-07。ストアのビルドは `npm run sync:store` で 2026.11.1・io・mistems だけを同梱〔script/bundled-variants.json〕。www 984MB → 182MB。iOS シミュレータで同梱に無い 2026.10.1 を OTA から取って開くことを確認。残: 2.0.4 の審査の前に `--native 2.0.4` の OTA を production に出す） |
| 中 | - | [0023-squash-ririca-feature-branches.md](.claude/addf/plans/0023-squash-ririca-feature-branches.md) | 未着手・要オーナー確認（2026-12-18 起案。`ririca/*` 26 コミットを機能ごとの 14 本にまとめ、次の全 variant の作り直しで rerere を取り直す。確認: 着手の時期・まとめ方・force push） |
| 中 | - | [0022-ota-delta-and-delivery-redesign.md](.claude/addf/plans/0022-ota-delta-and-delivery-redesign.md) | 項目 1・2 実装済み／項目 3 現状維持クローズ（2026-12-09。項目 1: `FRONTEND_STABLE_CHUNKS=1` A/B で 349→1 件＋ネイティブ WebView HTTP キャッシュ掃除；項目 2: 言語別配信を updater 本番デプロイ＆`release/2.0.4` シェルへ他 variant 言語事前取得込みで実装；項目 4: `RIRICA_FRONTEND_ONLY_BUILD=1` 検証用オプトイン。残: Opus レビュー・30 variant 再構築時展開） |
| 低 | - | [0015-sentry-stack-customization.md](.claude/addf/plans/0015-sentry-stack-customization.md) | まだ着手しない（2026-12-03 起案。URL の統一・in-app の範囲・まとめ方・送る前の加工。ソースマップ着手時に合わせて行う） |
| 低 | - | [0018-cluckey-variant.md](.claude/addf/plans/0018-cluckey-variant.md) | 保留（2026-12-04 起案。Cluckey〔mkkey.net、Calckey 系・Misskey 13 相当〕への対応。オーナー判断で対応しない。Sentry に Cluckey 由来の失敗が溜まってきたら見直す） |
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
| 3 | [0008-native-session-login.md](.claude/addf/plans/0008-native-session-login.md) | 完了（2026-12-01。パスワードログイン（CapacitorHttp）でネイティブトークンを取得し push 購読を成立。TestFlight ビルド (5) で実機通知受信まで実証。残課題は項目3 の UI 並び（owner_feedback 待ち）のみ） |
| 3 | [0003-push-notification-design.md](.claude/addf/plans/0003-push-notification-design.md) | 完了（2026-12-01。WebPush→FCM 中継・Android E2E・iOS 実機配送まで全フェーズ実証。iOS の実機配送は Plan 0007/0008 と合流して決着） |
