# Plan 0020: 非 Misskey コード全体の最適化と P0 障害・肥大化の解消

## 実装状況: Phase 1〜5 完了・Opus レビュー反映・Workers 3 本デプロイ＆カスタムドメイン移行完了（2026-12-09。残: 実機での最終スモーク確認・2.0.2/2.0.3 OTA 配信・2.0.4 ストア提出）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（実機での確認・OTA の配信・2.0.4 の提出は済み）

owner_feedback: 済

> 出典: 2026-12-09 オーナー指示（Misskey オリジナル以外の全領域の監査・最適化計画。実装着手はオーナー合図待ち）

## 関連 Plan

- [Plan 0022: OTA の差分を小さくし、端末が取る量を減らす](0022-ota-delta-and-delivery-redesign.md) — 同じ時期の最適化の対になる計画（チャンク名連鎖解消・言語別配信・fluent 絵文字後取り・variant ビルド短縮）。本 Plan の Phase 1-A・Phase 3 完了後に Plan 0022 項目 1 へ進むと効果を測りやすい
- [Plan 0009: マルチ frontend 同梱とバージョン切り替え](0009-multi-frontend-variants.md) — variant の同梱・`scripts/` 削減・fork 固有アセット分離
- [Plan 0011: アカウント別の通知フィルタとリアクション絵文字](0011-per-account-notification-filters-and-reaction-emoji.md) — `relay/` と iOS NSE の最適化・バグ修正
- [Plan 0012: シェアリンクと共有シート](0012-share-link-and-action-sheet.md) — iOS ShareExtension・Android 共有の ANR / `@MainActor` 修正
- [Plan 0013: Sentry エラー監視](0013-sentry-error-monitoring.md) — `loadSentry()` 競合・リスナーリーク・スクラブ最適化
- [Plan 0017: 自前ライブアップデート](0017-self-hosted-live-update.md) — `updater/` KV 削減・カスタムドメイン・R2 直結 CDN・`ota-publish.mjs` 高速化

## 目的

Misskey 本体のオリジナルコードを除く全領域（`src/shell/`・`src/shell-sentry/`・`relay/`・`updater/`・`embed/`・`ios/`・`android/`・`script/`）に蓄積した帯域・ディスク肥大化、潜在クラッシュ/ANR/OOM、ランタイムリーク、Workers コスト非効率、およびビルド・構造負債を 5 フェーズで解消する。

## 現状の挙動

1. **OTA・バンドル肥大化**:
   - `script/stub-vendor-emoji-assets.mjs` の macOS `tar` に `COPYFILE_DISABLE=1` が無く、`ios/App/App/public/` と `android/app/src/main/assets/public/`（および `ota-builtin-hashes.json`）に AppleDouble `._*` が 7,154 個混入。
   - `ririca-main-juice` 由来の 32.3 MB SoundFont（`GeneralUser-GS.sf2`）が共通 `www/client-assets/` に混入し、全 OTA ユーザーへ毎回配信されている。
   - locale-inlined な 30 variant（`square` 以外）で実行時に使われない `scripts/`（14,022 ファイル / 162.6 MB）と `manifest.json`（7.2 MB）が `www/`・OTA・ストアに同梱されている。
2. **Workers の P0 バグ・コスト**:
   - `updater/src/release.ts` の `Object.hasOwn` 抜けにより公開 `POST /manifest` に `variants: ["toString"]` で 500 クラッシュ。
   - `updater/src/index.ts` の `PUT /admin/config` が不正 JSON 受信時に本番設定を空デフォルトで上書き。
   - `relay/` で `readAllNotifications` が音付き「新しい通知」として誤発報、`X-Delete-Token` が `!==` 比較、1 通知あたり 8〜10 回 `JSON.parse`。
   - `*.workers.dev` ではエッジキャッシュ・R2 カスタムドメイン・WAF Rate Limiting が効かない（オーナー決定: `ririca.riinswork.space` ＋ 必要に応じ `ririca-cdn.riinswork.space` へ移行）。
3. **ネイティブ（iOS / Android）の P0 障害**:
   - iOS NSE（24 MB 制限）でサイズ上限なしダウンロード＋フル解像度 `UIImage(data:)?.pngData()` デコードによる OOM、および `contentHandler` 競合。
   - Android `MainActivity.java` の `rewriteSendIntent()` がメインスレッドで共有ファイルを同期コピー（動画共有で ANR）。
   - iOS `ShareViewController.swift` の `Task {}` が `@MainActor` 継承でメインスレッド描画・ファイル I/O。
4. **シェル・ビルドの性能・構造負債**:
   - `launcher.js`（4,544 行モノリス）、正常起動時に解除されない永久 `MutationObserver`、`startErrorReporting()` の 2〜3 重競合、27 本未バンドル JS＋`store-update.js` 二重ロード、`build-shell.mjs` の 67 秒フル再構築、`frontends/` の 7.4 GB 肥大化。

## 変更内容（フェーズ）

### Phase 1: 重大バグ・クラッシュ・誤配信の即時止血（P0）

推奨着手順: **1-B（Workers 公開 API の実害最優先） → 1-A（2.0.4 の `sync:store` より前に反映） → 1-C（`release/2.0.4` ネイティブ）**

- **Phase 1-B（ブランチ `2.0`・最優先）**: `updater/`・`relay/` の P0 バグ・セキュリティ修正
  - `updater`: `Object.hasOwn` 修正、`PUT /admin/config` の不正 JSON 400 化、`decodeURIComponent` ガード、`validateRelease` 強化。
  - `relay`: `readAllNotifications` 等の非通知イベント誤発報修正、`displayNameOf` 空文字修正、`emoji.ts` `new URL` ガード・`https:` 統一、`X-Delete-Token` の `timingSafeEqual` 化、UUID 検証、ボディ/`recordSize` 上限、SSRF 防御（本番 `localDev` 無効化＋プライベート IP 遮断）。
- **Phase 1-A（ブランチ `2.0`・2.0.4 ビルド前）**: OTA・バンドル肥大化と AppleDouble 根絶
  - `script/stub-vendor-emoji-assets.mjs`: `COPYFILE_DISABLE=1` / `--no-mac-metadata`、`try/finally` 清掃、lock 書き換え検証。
  - `script/build-shell.mjs` & `script/ota-publish.mjs`: `._*` / `.DS_Store` / `mockServiceWorker.js` / `manifest.json` 除外。`boot.js` が locale-inlined の variant から死蔵 `scripts/` を除外。`*.sf2` を共通 `client-assets/` から外し、該当 variant（`juice`）の `www/vite/<flavor>/client-assets/` に配置＋`src/shell/instance-path.js`・`launcher.js` で variant 固有 `/client-assets/` を解決。
- **Phase 1-C（ブランチ `release/2.0.4`）**: ネイティブ（iOS / Android）P0 修正
  - iOS `NotificationService.swift`: ストリーミング上限 DL＋`CGImageSource` ダウンサンプリング＋並列取得＋排他単発 `contentHandler`。
  - Android `MainActivity.java`: 共有ファイルコピーのバックグラウンド化（ANR 解消）、`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`、エラー時中途ファイル削除、動画 MIME フォールバック修正。
  - iOS `ShareViewController.swift`: `@MainActor` 分離、キャンセル時の `collectTask.cancel()`、二重タップ防止、`loadItem` 統合。

### Phase 2: シェル起動・ランタイム性能の最適化（ブランチ `2.0`）

- 永久 `MutationObserver` 解除、`embed-relay.js` 軽量化、`loadSentry()` 競合＆リスナー重複修正、常時オン入力トレース停止、`fetch` ラッパー統合。
- esbuild によるシェルバンドル化（ブートチャンク＋ランチャー動的分割。**注意**: WKWebView の旧 JS キャッシュ残留前例を踏まえ、`?v=` 付与・Sentry `rewriteFrame`・ソースマップ突き合わせを必ず検証すること。`store-update.js` の二重評価もバンドル化で根本解消）、CSS 分離、`ririca-hero.png` WebP 化、`boot.js` 二重 GET 廃止。
- 起動・ログイン並列化: `setupNativeShare`/`setupNotificationTap` の並列化に加え、**`detectVariant()`（`launcher.js:780` 付近）の `refreshCatalog`（最大 5 秒）と `/api/meta` の直列待ちを並列化**。
- `loadAccounts`/`displayHost`/`bundleInfo` キャッシュ化、`server-suggest.js` NFKC 事前計算＋`"v"` 削除、**サーバー切替時の IDB 退避・復元・削除 3 段直列（`launcher.js:908-951`）と全量展開の見直し**、Sentry スクラブ改善。

### Phase 3: Cloudflare Workers コスト・カスタムドメイン移行（ブランチ `2.0`）

- `updater`: `releases:<native>` 非正規化（`/check` 13 KV reads → 1〜2）、`handleManifest` `ctx.waitUntil`・ストリーム解放・`FixedLengthStream`、`PUT /admin/files` ストリーム化、`findMissingFiles` の `BUCKET.list` 化。
- `relay`: 単一 `JSON.parse`、FCM OAuth トークン共有キャッシュ＋401 リトライ＋タイムアウト、`ctx.waitUntil`、絵文字 L1 キャッシュ＆負キャッシュ修正・**`/api/emoji` タイムアウト 5 秒 → 2 秒へ短縮**、`confirmed` RMW 競合＆7 日失効修正。
- サブドメイン移行: `ririca.riinswork.space`（Workers パスルーティング）＋ `ririca-cdn.riinswork.space`（R2 カスタムドメイン直結・暗号化 OTA ファイル専用）。既存 `*.workers.dev` は併設して無停止移行。

### Phase 4: ネイティブ品質・パリティ・パッケージング（ブランチ `release/2.0.4`）

- iOS `RiricaSharePlugin.swift` / `ViewController.swift` / `AppDelegate.swift` / `Fastfile` / `Splash.imageset` / `Info.plist` / `project.pbxproj` の修正・最適化。
- Android `RiricaSharePlugin.java` / `RiricaSystemBarsPlugin.java` / `build.gradle`（`shrinkResources`・ロケール限定・リリースガード）/ `proguard-rules.pro` / `gradle.properties` / `AndroidManifest.xml` の修正・最適化。

### Phase 5: ビルド・OTA パイプライン＆構造刷新・CI（ブランチ `2.0`）

- `build-shell.mjs` の差分ビルド化・ソースマップ分離＆97.6% 無変換高速化、`--store` キャッシュ破壊修正。
- `ota-publish.mjs` の二重暗号化廃止・並列化・ロックファイル追加、`upload-sourcemaps.mjs` 並列化。
- `frontends/` の言語剪定（−5.5 GB）、`integrate-tag-flavor.sh` 削除（`.claude/skills/add-frontend-variant/SKILL.md` 更新含む）、`resolve-flavor.py` の `git add -A` 修正、宣言的 `flavors.json` 化。
- `launcher.js` 段階分割、GitHub Actions 最小 CI、正典ドキュメント同期。

## 影響範囲

- `2.0`（OTA 配信可能）: `src/shell/`, `src/shell-sentry/`, `script/`, `test/`, `relay/`, `updater/`, `embed/`, `docs/`, `TODO.md`, `README.md`, `CLAUDE.repo.md`
- `release/2.0.4`（ストア申請用）: `ios/`, `android/`

## テスト方針

- 各 Phase で `npm run lint`, `npm test`, `relay` / `updater` / `embed` の `npm test` + `typecheck` を通過させ、修正したバグごとの回帰テストを追加する。
- サイズ・所要時間は Phase 前後で実測比較する。

## 破壊的変更の許容範囲

- なし（既存 2.0.2 / 2.0.3 ストア版・既存 Push 購読・既存 OTA クライアントとの後方互換を維持する）。

## 要オーナー確認

- Workers の本番デプロイおよび Cloudflare DNS / R2 カスタムドメイン設定（Phase 3）はオーナー確認後に実施。
- ローカルディスクの大型残置物（`ios/App/build` 16 GB・ビルドディレクトリ 6 つ、`frontends.bak` 3.4 GB）の削除可否。
- 運用規約の確認: シェルの OTA は `--native 2.0.2` と `2.0.3` を直列 2 回に分けて配信（同時実行禁止）、`share-timeline` 等のシェル新機能は `release/2.0.4` のみに入れ `2.0` に混ぜない。

## 完了条件

- [x] Phase 1-A: AppleDouble 0 件・`GeneralUser-GS.sf2` の `juice` 限定配置・死蔵 `scripts/` ＆ `manifest.json` 除外、テスト通過（`2.0` `8270eb0`・レビュー修正 `f724e7f`/`8f53962`）
- [x] Phase 1-B: `updater`・`relay` の P0 バグ＆セキュリティ修正、全ユニットテスト＋型チェック通過（`2.0` `b54eb39`・レビュー修正 `f724e7f`）
- [x] Phase 1-C: iOS NSE / ShareExtension・Android `MainActivity` の P0 修正、iOS/Android ビルド通過（`release/2.0.4` `2d57d11`・レビュー修正 `ae5da24`/`f3951cc`）
- [x] Phase 2: シェル起動・ランタイム最適化、Playwright E2E・全テスト＋ビルド通過（`2.0` `d014d3f`・レビュー修正 `f724e7f`）
- [x] Phase 3: Workers コスト最適化＋`ririca.riinswork.space`（3 Workers パスルーティング）＆`ririca-cdn.riinswork.space`（R2 カスタムドメイン＋CORS）移行・本番デプロイ＆HTTPS疎通確認完了（`2.0` `8745d19`/`9b71108`/`4ab228d`）
- [x] Phase 4: ネイティブ品質・パッケージング最適化、iOS/Android ビルド通過（`release/2.0.4` `bf971d0`・レビュー修正 `12a455d`/`f3951cc`）
- [x] Phase 5: ビルド/OTA パイプライン高速化（ウォームビルド 0.58 秒）・`launcher.js` 分割・CI・ドキュメント同期・不要キャッシュ 19.4 GB 削除完了（`2.0` `09466df`/`8f53962`）
