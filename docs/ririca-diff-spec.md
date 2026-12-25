# Ririca 差分仕様書 — v1.5.3 から抽出した「本家に対する本質的差分」

MissRirica 1.5.3（このリポジトリの `origin/main`、Misskey v13.6.1〜v13.11.3 断面ベース）が
本家 `packages/frontend/src` に加えていた変更の完全な棚卸し。
出典は `origin/main:mypatch.patch`（50ファイル・3,269行。ただし約1/3は prettier ノイズで実質差分なし）。

2.0 ではこのコードを機械的に移植しない。**この文書を仕様書として、各ユニットを
現在の misskey/develop に対する機能ブランチとして再実装する。**

## 差分の根本原理

本家 frontend は「`window.location.origin` = 接続先インスタンス」を前提とする。
MissRirica は「アプリの配信元（Capacitor WebView）≠ インスタンス。接続先はログイン時に決まり、
アカウント切替で変わる」。1.5 の本質的差分のほぼすべてが、この前提の破壊箇所リストである。

### 2.0 での攻略法（v13 時代との違い）

現在の develop では本家自身が半分解決している:

- backend が HTML に `<meta property="instance_url">` を注入し、
  `packages/frontend-shared/js/config.ts` がそれを読んで `host` / `url` を導出する（実装済み）
- 残る固定点は同ファイルの `apiUrl` / `wsOrigin` の2定数（`window.location.origin` 固定）のみ

よって 2.0 の設計は:

1. シェルがアプリ起動**前**に、選択中インスタンスの URL を `instance_url` メタとして DOM に注入
2. fork 側パッチは「`apiUrl` / `wsOrigin` を `address`（=メタ）由来にする」2行+α のみ
3. インスタンス／アカウント切替はリロード方式。config は静的定数のままでよい

これにより 1.5 で最も痛かった「config.ts を `$i` 依存にする」逆転（config→account の循環依存で
os.ts / stream.ts の改造が芋づる式に必要になった元凶）が不要になる。

## ユニット別仕様

### U1: instance-origin-decouple（接続先の動的化）

v1.5 での該当差分:

| v13 ファイル | 変更内容 |
|---|---|
| `config.ts` | host/hostname/url/apiUrl を `$i.instanceUrl` から算出。wsUrl・updateLocale 削除 |
| `os.ts` | api/apiGet を `new Misskey.api.APIClient({origin: $i?.instanceUrl})` 生成に変更 |
| `stream.ts` | stream を「$i がある時だけ `$i.instanceUrl` に接続」に変更（未ログイン時 null） |
| `components/MkMention.vue` | avatar URL を `${$i.instanceUrl}/avatar/...` に |
| `pages/about.vue` | version をインスタンスごとに localStorage から取得 |

2.0 での実装方針: 上記の大半は**メタ注入方式で消滅**する。fork 側に残るのは
`frontend-shared/js/config.ts` の apiUrl/wsOrigin の2行と、未ログイン時に stream/api を
生成しない起動ガード。upstream PR は出さず、fork 機能ブランチとして保持する
（Questions.md Q1 のオーナー回答 (b)、2026-12-01）。

Phase 0 で**実証済み**（本文書末尾の検証結果参照）: 2行パッチは
`ririca/instance-origin-decouple` ブランチのコミット `549eb2a606` として存在する
（Phase 0 時点の `4ed41b6420` を最新 develop へ rebase・reword したもの。Phase 1）。
なお「未ログイン時の起動ガード」は develop では不要になっていた（検証手順の STEP1 として
未ログイン状態で別オリジン配信ページを開き、visitor UI が表示されることをスクリーンショットで
実地確認。既存コードの `stream.ts` が `$i` の有無で接続オプションを分岐するため）。

### U2: standalone-frontend（シェルから読める静的ビルド）

v1.5 当時の該当差分:

| 項目 | 変更内容 |
|---|---|
| `i18n.ts` + `src/locales/` | サーバー配信 locale を廃し、全言語 JSON を直 import してバンドル。Ririca 独自文言（`ririca.*`）をオーバレイ（`script/createLocal.sh`） |
| `src/assets/` | client-assets を同梱し vite alias で解決 |
| `init.ts` | ServiceWorker 登録の解除、`vite/modulepreload-polyfill` 削除 |
| `scripts/emoji-base.ts` | Twemoji/FluentEmoji を外部 URL に（要再検討: インスタンス相対でよいか） |

2.0 での実装結果（Phase 1、`ririca/standalone-frontend` コミット `8689416b1f`。2026-12-18 のまとめ直しの前は `309247dd53`）:
**SW 登録スキップのみ**（`frontend/src/utility/initialize-sw.ts` に「配信オリジン ≠ インスタンス
なら登録しない」ガード約4行。メタ無しでは挙動不変）。
locale 同梱は現 develop がビルド時インライン化（言語別バンドルを `/vite/` 相対で配信）する
ため不要、vite の base/asset 変更も不要と判明した。

サーバーの管理者が設定した解析・監視も、standalone 配信時は動かさない（同ブランチ）:
- `telemetry.ts` の Sentry（sentryForFrontend）を初期化しない（`1f0f9e590b`。まとめ直しの前は `cd4a98351f`）
- `analytics.ts` の `initAnalytics` で Google Analytics（googleAnalyticsMeasurementId）を読み込まない（`f997269183`、2026-12-17。まとめ直しの前は `2dd6188441`）

どちらも「配信オリジン ≠ インスタンス」で判定する。Sentry を `boot/common.ts` の中で初期化する古いベース
（2025.12.2・2026.3.2〜2026.6.0・cherrypick・yodangang・haibala・signalsky・taiyme・type4ny）と、
io・nijimiss の vue-gtag（googleAnalyticsId）には fork の止めが当たらない。
そのため、シェルの `src/shell/tracker-block.js` が `/api/meta` の応答と控えた `instance` からこれらの設定を外し、
既知の送り先（googletagmanager.com など）への読み込みと送信も止めている。Ririca 独自文言のオーバレイ（ja/en/ko）は
`ririca.*` を使う文言が実際に生まれた時点で別ブランチとして検討する。

### U3: token-signin（ログイン導線）

v1.5 での該当差分:

| 項目 | 変更内容 |
|---|---|
| `components/MkSignin.vue` | パスワード/TOTP/WebAuthn を廃し「インスタンス選択 + アクセストークン直入力」に置換 |
| `src/miauth.ts`（新規） | MiAuth フロー（authUrl / getToken）の独自実装 |
| `pages/welcome.vue` ほか | エントランスを Ririca 用に置換（利用規約チェック・言語選択） |

2.0 での実装結果（Phase 2、`ririca/token-signin` コミット `33e2d2f43c`。2026-12-18 のまとめ直しのあとは `08abda0992`）:
**MkSignin の置換は不要と確定**。ログインはシェルの Riricaメニュー（アカウント台帳 + トークン入力）が担い、
fork 側は signin の入口2つ（MkVisitorDashboard.signin / pleaseLogin）を standalone 時に
`window.__ririca.openLauncher()` へ委譲するだけ（+33行。`utility/ririca-bridge.ts` を
ブリッジのハブとして新設し、フック無しでは従来ダイアログにフォールバック = 挙動不変）。
同一サーバーのアカウント追加用 MkSigninDialog（accounts.ts の `getAccountWithSigninDialog`）は、2026-12-25 から standalone では
Riricaメニューに委ねる（`eed196e952`。追加したアカウントが台帳に入らず一覧から消えるため）。フックが無ければ従来どおりダイアログを出す。
2026-12-25 から、投稿フォームのアカウントの選択（`getAccountMenu` の `withExtraOperation: false`）と `getAccounts()` も
standalone では台帳の接続中のサーバーのアカウントから組み、トークンはシェルのブリッジ `getAccountToken(id)`
（接続中のサーバーの台帳のアカウントのトークンだけを返す）から受け取る（`8d5466551b`。Cluckey は `ririca-cluckey/standalone` の
`7916375cc3`・`f1908e6752`。トークンが取れなければ投稿を止める）。
`prefer.s.accounts` に残った台帳に無いアカウントは出さない。
2026-12-26 から、設定のアカウントの一覧（`pages/settings/accounts.vue`）も standalone では台帳の接続中のサーバーのアカウントから組む
（store にユーザー情報が無いアカウントは台帳の名前とアバターで出す）。切り替え（`switchAccount`）は台帳の使用中のアカウントを変えて開き直し、
追加は Riricaメニューのログインの画面（`openLauncher({ view: 'signin' })`）、削除は「Riricaメニューで削除」として Riricaメニューのアカウントのタブを開く
（`5dcd5b3120`。Cluckey は `ririca-cluckey/standalone` の `62ade8990a`）。frontend の保存だけを書き換えると、開き直したときにシェルが台帳の使用中のアカウントで開くため。
MiAuth 導線は未実装（将来、Riricaメニュー側の改善として検討する。fork 差分は不要の見込み）。

### U4: multi-account（インスタンス横断のアカウント管理）

v1.5 での該当差分:

| 項目 | 変更内容 |
|---|---|
| `account.ts` | 全メソッドに instanceUrl を追加。アカウントを instanceUrl 付きで IndexedDB 永続化 |
| `pages/settings/accounts.vue` | 各アカウントを対応インスタンスの APIClient で解決 |
| `components/MkMenu.vue` | ユーザーメニューに host 表示 |
| `theme-store.ts` / `pizzax.ts` | サーバーレジストリ同期を無効化（インスタンス間で共有できないため） |

2.0 での実装結果（Phase 2、シェル側のみ・fork 差分ゼロ）:
シェルの台帳 `ririca:accounts`（`{id, instanceUrl, username, name, avatarUrl, account}[]` +
`ririca:activeAccountId`）で複数サーバー × 複数アカウントを管理し、Riricaメニューがサーバー別に
グルーピング表示。切替 = メタ + `localStorage['account']` 書き換え + リロード。
接続先が変わるブートでは本家のインスタンスキャッシュ（`instance` / `instanceCachedAt`）を
シェルが破棄して混線を防ぐ。frontend には現在のアカウントしか注入しないため、投稿画面の
アカウントスイッチに他サーバーが現れない（**設計上**の帰結。必須要項6）。
レジストリ同期（theme-store / pizzax）のインスタンス間の混線は未観測 — 発生したら
キャッシュ破棄リストの拡張で対応する。

### U5: native-hooks + push（ネイティブ統合）

> ブリッジの実体は U3 で新設した `frontend/src/utility/ririca-bridge.ts`（`ririca/token-signin`）に
> ある。U5 のフックを増やすときはこのファイルに集約する。

v1.5 での該当差分（**2.0 ではこの方式を採らない**）:

| 項目 | 変更内容 |
|---|---|
| `init.ts` | Capacitor Device/App を直 import、async ブートストラップ化、Android backButton、OneSignal 登録、通知トークンを自前サーバーに POST |
| `scripts/theme.ts` | applyTheme 末尾で iOS StatusBar のスタイル連動 |
| `pages/timeline.vue` | カメラ権限リクエスト |

2.0 での実装結果（2026-12-01）:
**push は fork 差分ゼロで実装完了**（`ririca/push-hooks` は不要と確定）。
- 購読はシェルが Misskey API（`sw/register` / `sw/unregister`）を直接呼ぶ
- 中継は Cloudflare Workers（`relay/`。WebPush の aes128gcm を復号し FCM HTTP v1 へ配送、
  購読失効は 410 で Misskey 側の掃除に任せる）
- `window.__ririca` ブリッジは U3 で導入済みの `openLauncher` のみ。native-hooks（U5 の残り）は
  テーマ連動など別用途が生まれた時点で検討する
- iOS への配送は APNs Auth Key の Firebase 登録待ち（シェル側は Android のみ有効化中）

### U6: store-compliance（規約系）+ mobile-ui（UI 小改修群）

**実装済み**（Phase 2、`ririca/store-compliance` コミット `108e7a8803`）:
シェル実行時のみ（判定は「`url !== window.location.origin` かつ `'__ririca' in window`」—
U2 のオリジン比較にシェルのブリッジ存在を重ねた条件。リバプロ等の通常 Web 配信を誤爆しない。
裏返しに、シェル以外の standalone 静的配信では非表示は効かない）、
寄付ダイアログ・AGPL§13 ソース通知ポップアップ（必須要項2。同等案内は about に常設）・
about の寄付リンク・visitor の登録導線（MkVisitorDashboard / visitor.vue ヘッダ）を非表示にする。
判定式は各ファイルに重複して書く方針（ブランチ間のコンフリクト回避を優先。5箇所）。

**未実装**（`ririca/mobile-ui` として将来実装）:

v1.5 での該当差分（各々独立・小規模、残りは `ririca/mobile-ui` として将来実装）:

- `ui/_common_/common.vue`: StreamIndicator・ローディングバー抑制
- `components/MkDonation.vue`: 寄付誘導 → MissRirica の使い方リンクに差替
- `pages/settings/index.vue`: Email 未設定警告の削除
- `ui/visitor/b.vue`: GitHub リンクを Misskey/MissRirica の2択ポップアップに
- 実績アイコン・バッジ色の変更、`$i?.policies?.` のオプショナル化 ほか

2.0 での方針: 1本の `ririca/mobile-ui` ブランチにまとめる。個々は現物を見て取捨選択。

## v1.5 差分のうち捨てるもの

- prettier 由来のフォーマット差分（`mypatch.patch` の約1/3）— 本家フォーマットに完全準拠する。
  **フォーマットを本家から変えないことが squash/rebase 運用の最重要規約**
- `.orig` / `.rej` のマージ残骸
- `scripts/sound.ts` の Web Audio 化 — 本家がサウンド機構を刷新済みのため現物確認してから判断
- `scripts/upload.ts` の blueimp-load-image 化 — 同上
- plan.md の複数クライアントバージョン同梱構想 — 2.0 のスコープ外

## 検証事項（Phase 0）— 検証結果: **Go**（2026-07-21 実施）

検証環境: misskey/develop（b51d5ba0a0、2026.7.0-beta.1）を worktree
`ririca/instance-origin-decouple` でビルドし、パッチ済み frontend を `http://localhost:55173` から
静的配信、インスタンス（同ソースの backend + docker db/redis）は `http://localhost:53000`。
ポート違い = 別オリジンとして Playwright（Chromium）で実地検証した。

1. **クロスオリジン API — OK**。Misskey backend の API は `access-control-allow-origin: *` を返し、
   preflight で `authorization,content-type` を許可。認証は body の `i` と `Authorization: Bearer` の
   **両方が有効**。公開インスタンス（misskey.io / misskey.dev）でも 2026-07-21 時点で `*` を実測確認
   （`/api/meta` への Origin 付き POST と `/api/notes/timeline` への OPTIONS preflight。
   `Origin: capacitor://localhost` でも許可される）。CORS `*` は本家 `ApiServerService.ts` の
   cors 設定由来だが、リバースプロキシ側で絞るインスタンスが存在しうる点は保証外
2. **WebSocket ストリーミング — OK**。パッチ後の `wsOrigin` により
   `ws://<instance>/streaming?i=<token>` へ接続し、チャンネルメッセージ受信・
   ノート投稿のリアルタイム反映（リロードなし）まで動作
3. **メタ注入 + 2行パッチで TL 表示 — OK**。`instance_url` メタ + config.ts の
   apiUrl/wsOrigin 2行変更（コミット `4ed41b6420`）のみで、トークンログイン
   （`localStorage['account']` に `{...me, token}` を注入してリロード = 1.x と同じシェル方式）→
   ホームタイムライン表示まで到達。API 経由で作成したノートのストリーミング反映と、
   WS 越しの notification チャンネルメッセージ受信も確認（frontend の投稿フォーム・通知 UI の
   操作検証は未実施 — Phase 2 以降のスコープ）。`/vite/` アセットパスは配信オリジン相対で、
   配信サーバーが `built/_frontend_vite_` をマウントすれば足りる
4. **origin 前提の漏れ — 実質1件のみ**。実地（全ネットワークリクエスト監視）+ 静的 grep の両面で確認:
   - `utility/initialize-sw.ts` が配信オリジンの `/sw.js` を登録しようとして失敗（console error のみ、
     動作影響なし）→ U2 の「SW 登録スキップ」で対応（想定どおり）
   - identicon・アバターはインスタンス側 URL に解決され問題なし。locale は言語別バンドルとして
     `/vite/` 配下から配信されるため漏れではない
   - `pages/auth.vue` / `pages/miauth.vue` のコールバック URL 系は location 依存だが、
     ログイン導線は U3 で置換予定のため Phase 0 では影響なし
5. **Capacitor WebView（`capacitor://localhost`）の Secure Context — 基本線は Phase 1 で確認済み**。
   Phase 0 時点では CORS 面のみの確認だったが、Phase 1（2026-12-01）で iOS シミュレータの
   Capacitor WebView から以下を実地確認した（Progress 2026-12-01 の記録と
   docs/images/phase1-*.png 参照）:
   - misskey.io への visitor 接続で frontend がブート・描画
   - ローカル開発インスタンス（orb-dev-server の dev1）へのトークンログイン →
     ホーム TL 表示 → WS ストリーミング（API 投稿のリロードなし反映）
   - 平文 HTTP のローカルインスタンスには Info.plist の ATS 例外（localhost +
     サブドメイン）が必要
   `crypto.subtle` 等の個別 API の挙動は網羅しておらず、露見したら U3（ログイン導線）以降で扱う

検証手順の詳細は `.claude/addf/knowhow/misskey-standalone-frontend.md` を参照。
