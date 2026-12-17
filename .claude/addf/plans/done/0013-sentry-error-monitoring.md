# Plan 0013: Sentry によるエラー監視の恒久化（+ サーバー向けテレメトリの遮断）

## 実装状況: 大部分実装済み（2026-12-02）— Sentry プロジェクト作成（riins-workspace-cp / missririca、Capacitor、エラー監視のみ、IP を保存しない設定オン）、シェルへの @sentry/capacitor 4.6.0 組み込み（オプトイン・既定オフ・スクラブ）、バージョン不一致の警告送信まで実装し、Web と iOS 実機からの受信を確認。残: 3本指診断のドキュメント化、レーンの release 作成（任意）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（ソースマップと 3 本指の診断の文書化は済み。スタックの見せ方の残りは Plan 0015）

### 2026-12-02 の実装メモ
- SDK は `src/shell-sentry/entry.js` を build-shell が esbuild で `www/sentry.js` にまとめ、
  launcher.js が「エラー報告」オンのときだけ動的 import する（オフなら読み込みもしない）
- スクラブ: user は `{ ip_address: null }` に置き換え、request の cookies/headers/data を削除、
  URL はクエリとハッシュを落とす、トークンらしいキーは伏せ字、console と UI クリックの文言は送らない
- Sentry 側が通信元 IP から推定する地域（市区町村レベル）は、IP を保存しない設定でも表示される
  （クライアント側では止められない。必要なら tunnel 経由の送信を検討）
- バージョン不一致: `reportVersionMismatch` が warning を送る。fingerprint を
  `['version-mismatch', serverVersion]` にして、サーバーのバージョンごとに 1 issue にまとめる
  （Plan 0010 の「不一致報告の収集」を Sentry で代替）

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
4. **ソースマップ（2026-12-03 オーナー決定で着手対象に格上げ）**: シェルは素の JS なので不要。
   variant（vite ビルド）のマップを Sentry に上げ、圧縮された関数名（`C` / `w` など）ではなく
   元のファイル名と行で読めるようにする。きっかけ: io の起動エラー（MISSRIRICA-7）でスタックが
   bundle の位置しか指さず、bundle を直接読んで原因（credentials: 'include'）を探した
   - マップは**アプリに同梱しない**（www のサイズを増やさない）。各 variant のビルドで
     マップを出力し（vite の build.sourcemap を 'hidden'）、Sentry にだけ上げて成果物からは消す
   - 上げ方: 新しい Sentry CLI（`npx sentry sourcemap upload`）。release は
     `missririca@<shellVersion>`（シェルの init と一致させる）。variant ごとに URL の接頭辞
     `app:///vite/<flavor>/` を付ける（build-shell が /vite/ → /vite/<flavor>/ に書き換えるため）
   - fork 側の変更（vite 設定）が要るかを確認する。要るなら ririca/* の機能ブランチに入れる
   - 認証は CI 用の組織トークン（SENTRY_AUTH_TOKEN）か、ローカルの `npx sentry auth login` 済みの資格情報
   - 確かめ方: わざと起動エラーを起こし、Sentry のスタックが元のソースの位置で読めること
   - 併せて: スタック先頭の `sentry.js`（Sentry 自身の fetch の包み）を in-app から外す設定も検討
   - **実装済み（2026-12-03、2026.11.1 で通しで実証）**。手順は CLAUDE.repo.md の Sentry の項
     - 方式: 突き合わせは「release + URL」。デバッグ ID 方式は配信する .js に登録用のコードを
       埋め込むため www の中身が変わり、build-shell の書き換えとの順序が複雑になるので採らない
       （`npx sentry sourcemap upload --no-rewrite`）
     - fork: `ririca/standalone-frontend` 69bda8c18a（vite の `sourcemap` を
       `FRONTEND_SOURCEMAP=hidden` のときだけ 'hidden' に。未設定なら挙動不変）。
       ririca-main-2026.11.1 には cherry-pick 済み（868c9ca716、push 済み）
     - 列のずれは 2 段ある: (1) locale inliner が言語ごとに文字列を埋め込む（scripts/ → <lang>/）、
       (2) build-shell の '/vite/' → '/vite/<flavor>/'。どちらも「編集の区間の並び」を求めて
       vite のマップの生成側の位置を写す（script/lib/sourcemap-shift.mjs）。(1) は fork の
       locale inliner を同じ入力で tsx から再実行して編集位置を読む（出力が実ファイルと一致した
       ものだけマップを作る）。照合: 450 チャンク × 3 言語で、元のマップと合成マップの元位置が
       7263 点すべて一致
     - フレームの URL: `src/shell-sentry/entry.js` の rewriteFrame（@sentry/capacitor 既定の
       RewriteFrames を置き換え）で `app:///vite/<flavor>/…` にそろえる。既定は Android・Web で
       `app://` を付けず `/vite/…` になっていた
     - 検証中に見つけた穴: Misskey の boot（common.ts）が起動の終わりに `window.onerror` /
       `onunhandledrejection` を null にするため、起動後の frontend の未捕捉エラーが Sentry に
       届いていなかった（SDK 初期化後に足されたリスナー内のエラーだけ届いていた）。entry.js で
       addEventListener による拾い直しを追加
     - 結果の例（Web、variant 2026.11.1）: `at HTMLDocument.<anonymous>
       (../../../packages/frontend/src/stream.ts:30:3)` とソースの抜粋が出る（試験の issue
       MISSRIRICA-A〜E は解決済みにした）
     - 残り: 他の 11 variant は次の全作り直し（build-all-flavors / build-flavor-only）で
       マップ付きになる（ririca/standalone-frontend の新コミットが統合で入るため）。作り直したら
       `npm run build:shell` → `node script/upload-sourcemaps.mjs`。fastlane レーンへの upload の
       組み込みと、iOS・Android 実機での確認は未実施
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
  - Web・iOS 実機・Android 実機（Pixel 5a、Android 14）でテストイベントの受信を確認済み
    （実機はネイティブ SDK 経由でデバイス情報付き）。ネイティブクラッシュそのものは未確認
- [x] オプトイン設定が効く（オフなら一切送信しない。オフのときは SDK を読み込まない作り）
- [ ] 3本指診断が恒久機能としてドキュメント化されている（CLAUDE.repo.md）
- [ ] variant のスタックがソースマップで元のファイルと行に戻る（項目 4）
  - 2026.11.1 を Web で確認済み（2026-12-03）。残: 他 variant の作り直しと upload、iOS・Android 実機での確認

## AI 実装時間見積もり

1 セッション（DSN があれば組み込み〜テストイベント確認まで）。
