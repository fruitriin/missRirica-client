# Plan 0013: Sentry によるエラー監視の恒久化（+ サーバー向けテレメトリの遮断）

## 実装状況: 一部実装（2026-12-02 起案・オーナー採用決定）— サーバー向けテレメトリの遮断は実装済み。Sentry 組み込みは DSN 発行（オーナー操作）後に着手

> 出典: オーナー指示（2026-12-02、「クラッシュレポーターは恒久対応としてほしい」
> 「リリカ由来のエラーがサーバーオーナーに飛ぶのは行儀が悪いから塞ぎたい」
> 「MCP・skill・CLI が使えて無料枠があれば Sentry 採用で決定」）

## 採用判定の根拠（2026-12-02 裏取り）

- **MCP**: 公式ホスト型 MCP サーバーあり（https://mcp.sentry.dev/mcp、OAuth。2026-10 も更新継続）
- **CLI**: sentry-cli（公式。release 作成・ソースマップアップロード等）
- **無料枠**: Developer プラン（無料・エラー 5K/月・1ユーザー）→ 導入時に公式料金ページで最終確認
- skill は公式には無いが、CLI + MCP があるためプロジェクト skill の自作は容易
- WebView 適性: @sentry/capacitor v4 は WebView の JS エラー + iOS/Android ネイティブクラッシュの
  両取り（Session Replay は Capacitor 非対応と明記 — 期待しない）

## 実装済み（2026-12-02）

- **サーバー設定テレメトリの遮断**: Misskey の telemetry.ts は /api/meta の
  `sentryForFrontend` でサーバーオーナーの Sentry を初期化する。standalone 配信では
  サードパーティクライアント由来のエラーがサーバー運営者に飛ぶことになり行儀が悪いため、
  `url !== window.location.origin` のときは初期化をスキップする
  （fork `ririca/standalone-frontend` cd4a98351f。11.1 / mistems へ統合済み）
- **実機診断（恒久化対象）**: シェルのエラーリングバッファ + 3本指 800ms 長押しで
  パス・中央最前面要素・直近エラーを表示（f279d532b3。オフラインで現場確認できる層として
  Sentry と併存させる）

## 残作業（項目）

1. **オーナー操作**: Sentry 組織作成 + プロジェクト（ios / javascript）作成 + DSN 発行。
   無料枠・データ所在の確認。MCP（mcp.sentry.dev）を Claude に接続するかも決める
2. **シェルへの組み込み**: @sentry/capacitor + browser SDK をシェル（launcher.js）で init。
   window レベルで frontend（全 variant）のエラーも拾える（fork 差分ゼロ）。
   breadcrumbs（タップ・遷移・fetch）を有効化。release は shellVersion + ビルド番号
3. **プライバシー設計**: 送信は**オプトイン**（ランチャの設定に「エラー報告を送る」トグル、
   既定オフ）。beforeSend で本文・トークン類をスクラブ。接続先インスタンスの URL は
   ホスト名のみに丸める
4. **ソースマップ**: シェルは素の JS なので不要。variant（vite ビルド）のマップは
   サイズと相談し、まずは無しで運用（モジュール名 + 行で十分当たりが付く実績）
5. **レーン組み込み**: fastlane beta に sentry-cli の release 作成を追加（任意）

## 影響範囲

- `src/shell/launcher.js`・`package.json`（@sentry/capacitor）・ランチャ設定 UI
- fork: 遮断のみ（実装済み）。Sentry 組み込みは fork に入れない
- ios/android: SDK のネイティブ部分（sync で配線）

## 要オーナー確認

1. DSN の発行（組織・プロジェクト作成はオーナーアカウントで）
2. オプトイン既定オフで良いか（開発ビルド/TestFlight は既定オンも検討の余地）

## 完了条件

- [x] standalone でサーバー設定の Sentry が初期化されない
- [ ] シェル経由で JS エラー・ネイティブクラッシュが Sentry に届く（テストイベントで確認）
- [ ] オプトイン設定が効く（オフなら一切送信しない）
- [ ] 3本指診断が恒久機能としてドキュメント化されている（CLAUDE.repo.md）

## AI 実装時間見積もり

1 セッション（DSN があれば組み込み〜テストイベント確認まで）。
