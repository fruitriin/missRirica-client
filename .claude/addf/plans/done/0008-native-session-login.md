# Plan 0008: frontend 内ログイン（ネイティブセッション）対応 — push 通知の成立

## 実装状況: 完了（2026-12-01。実機で通知受信まで実証）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（項目 3 の UI の並びは Riricaメニューの改善で決着）

TestFlight ビルド 2.0.0 (5) でオーナーがパスワードログイン（misskey.systems）→ 実機で
通知受信を確認（21:53:46 に misskey.systems からの WebPush が中継へ到達し FCM 転送 Ok —
中継ライブログの一次記録あり）。残課題は項目3 の UI 並び（オーナー方針確認 → 対応するなら
別 Plan or 軽微対応）のみで、本 Plan の完了条件からは独立。

### 実装の経緯

- 項目1 は **No-Go → 設計転換**: signin-flow は本体（SigninApiService.ts:85）が応答の ACAO を
  自オリジン固定にしており、ブラウザ fetch では読めない。CapacitorHttp（core 同梱の
  ネイティブ HTTP。CORS 非適用）で signin-flow を呼ぶ方式に切替
- 項目2 実装済み: パスワードログイン UI（2FA totp 対応・passkey は案内のみ）、
  tokenKind 記録（native/miauth/manual）、miauth スキップ + sw/register 403 での
  pushUnavailable 恒久スキップ、アカウント行の「通知オフ」表示（項目3 最小版）
- 追加実装: `script/dev-login.mjs` — テストユーザー確保 → パスワードログイン →
  sw/register / unregister をプロセス内で完結させる検証スクリプト（トークンの値を
  エージェントが扱わない運用のため。dev1 で全ステップ OK を確認済み）
- 併せて直した隣接バグ: (1) スキーム無しのローカルホスト入力が https に補完され
  dev 接続が壊れる（normalizeInstanceUrl を http に倒す）(2) sw/unregister は
  endpoint・auth・publickey の3つが必須なのに endpoint しか送っておらず常に 400
  （鍵を entry.push に保存して3点送付に修正。旧形式 entry は中継削除 → 410 掃除に委ねる）
- シミュレータ E2E 済み（2026-12-01 21:17）: dev1 へのパスワードログイン → TL ブート →
  sw/register 成功（サーバー側登録を show-registration で確認）。FCM 配送だけは
  シミュレータのトークンが FCM に UNREGISTERED と判定され中継が自動削除（シミュレータの
  APNs 制約。実機では起きない — 配送確認は完了条件3 の human-judgment）
- 残り: 品質ゲート（レビュー）、実機での配送確認（オーナー）

owner_feedback: 待ち
feedback_ask: ランチャ上のログイン手段の並び（MiAuth 主ボタンとの関係）と通知可否の見せ方の方針確認
feedback_since: 2026-12-01

> 出典: オーナー指示（2026-12-01、「2 で計画書起こして」— 実機通知不通の調査報告の案2を採用）

## 関連 Plan・知見

- [Plan 0003: push 通知設計](0003-push-notification-design.md) — WebPush→FCM 中継（relay/）。
  本 Plan は中継の手前「購読登録が 403 で成立しない」問題を解く
- [Plan 0007: fastlane / TestFlight](0007-fastlane-testflight.md) — 実機検証の配布経路（完了）
- knowhow [webpush-fcm-relay.md](../../knowhow/webpush-fcm-relay.md)「sw/register は 2023-12 以降
  サードパーティトークンで呼べない」— 本 Plan の背景調査の全記録

## 目的

実機（TestFlight 版）で push 通知を成立させる。そのために、1.x と同じく
**frontend の通常ログイン（username/password → ネイティブセッショントークン）で得た
アカウントをランチャ台帳へ取り込む経路**を実装する。

## 背景（調査結果の要約 — 2026-12-01）

- `sw/register` は GHSA-7pxq-6xx9-xpgm（2023-12-29、Critical）の修正で `secure: true` になり、
  **MiAuth・「設定→API」トークン（AccessToken）では 403**。ネイティブセッショントークン
  （`isSecure = user != null && token == null`）だけが通る
- 実機 E2E での症状はこれが根本原因だった（FCM トークン取得・中継への購読作成は成功、
  sw/register 403 → シェルが購読を掃除。misskey.systems で再現）
- 他クライアント: Milktea・MissCat は secure 以前の遺産で現行不成立。Kimis はポーリング+
  ローカル通知。**Aria が唯一の現行突破で、公式 Web の Scratchpad で `Mk:api('sw/register',…)` を
  ユーザーに手動実行させる**。frontend そのものを包む MissRirica 2.0 は、これをアプリ内で
  自動化できる構成上の強みを持つ（1.x は実際にこの方式で通知が成立していた）
- 本家に正規開放の動き: issue misskey-dev/misskey#18122 / PR #18123
  （`write:push-subscriptions` 権限の新設。2026-12-01 時点未マージ）→ 項目4 でウォッチ

## 現状の挙動

- ランチャのログイン手段は MiAuth（プライマリ、コミット 508239de67）とトークン直入力。
  どちらも AccessToken のため、ログイン・閲覧・投稿はできるが push 購読だけが毎回失敗する
  （「通知なしで続行」設計のため画面にエラーは出ない）
- visitor モード（未ログイン閲覧）はあるが、frontend 内でログインしても
  その 'account' はランチャ台帳に取り込まれない

## 変更内容（項目）

### 項目1: クロスオリジン signin の検証スパイク — **結果: ブラウザ fetch は No-Go**

- 計画時の想定（frontend 内ログインの応答をシェルが読む）は不成立と確定:
  signin-flow は本体が応答の ACAO を自オリジン固定にしている（SigninApiService.ts:85、
  dev1 と misskey.systems の実測で確認）。1.x 時代との差分は 2023-12 以降のセキュリティ強化
- 採用した代替: **CapacitorHttp（@capacitor/core 同梱のネイティブ HTTP。CORS の外側）**で
  signin-flow を呼ぶ。シミュレータ E2E でブリッジ経由の動作を実証済み（2026-12-01）
- パスキー必須アカウントは非対応（エラー文言で案内）。signin CAPTCHA 有効インスタンスも
  非対応（サーバーのエラーメッセージをそのまま表示）

### 項目2: シェル自前のパスワードログイン（実装済み — 当初案から転換）

- **対象**: `src/shell/launcher.js`、`src/shell/index.html`、`src/shell/launcher.css`
- ランチャに「パスワードでログイン（プッシュ通知対応）」節を追加し、
  CapacitorHttp で signin-flow → ネイティブトークン取得 → 既存の loginWithToken 経路で
  台帳保存する（2FA totp は確認コード欄の出し分けで対応）。
  当初案の「visitor で frontend 内ログイン → 台帳昇格」は項目1 の No-Go により破棄
- エントリに**トークン種別**（native / miauth / manual）を記録する。購読制御は:
  **miauth は最初からスキップ**（確実に AccessToken）、**manual は試行し、
  sw/register 403 を検出したら pushUnavailable を立てて恒久スキップ**
  （手入力はネイティブトークンの可能性があるため試行する価値がある。
  403 の再試行ゴミは pushUnavailable で止める）

### 項目3: ランチャ UI の並びと通知可否の案内（要オーナー方針確認）

- **対象**: `src/shell/launcher.js`、`src/shell/index.html`、`src/shell/launcher.css`
- MiAuth がプライマリになった現状（508239de67）との整理が必要。検討の軸:
  - 「通知が欲しい人」= frontend 内ログイン（ネイティブ）に誘導、
    「とにかく簡単に」= MiAuth、という2本立ての見せ方にするか
  - MiAuth／トークン直入力で入ったアカウントには「このログイン方法では通知を受け取れません」
    の注記（台帳の行 or 接続時トースト）を出すか
  - 既存の MiAuth アカウントを後からネイティブへ「格上げ」する導線（再ログイン案内）を置くか
- 文言・並びはオーナーの方針確認を取ってから確定する（feedback_ask）

### 項目4: PR #18123（write:push-subscriptions）のウォッチ

- マージ+インスタンス普及後は、MiAuth の MIAUTH_PERMISSIONS に `write:push-subscriptions` を
  足せば MiAuth 経路でも購読が通るようになる。その時点で項目2・3 の「native のみ購読」判定を
  「native または新権限あり」に緩める。本 Plan では TODO コメントとしてコードに残すまで

## 影響範囲

- `src/shell/`（launcher.js / index.html / launcher.css）
- `script/dev-login.mjs`（新規。dev 検証スクリプト）、CLAUDE.repo.md（手順追記）
- ドキュメント: docs/ririca-diff-spec.md の U4（通知）周辺に「購読はネイティブトークン前提」を追記
- relay/・ios/・android/ は触らない（購読の中身は既存のまま）

## テスト方針

- Playwright + dev インスタンス: frontend 内ログイン → 台帳昇格 → sw/register 成功
  （dev は VAPID 設定済みの前提。knowhow 参照）
- トークン種別ごとの購読試行の有無（native: 試行 / miauth・manual: スキップと案内）
- 実機 TestFlight: frontend 内ログイン（misskey.systems）→ 通知受信まで E2E
  <!-- human-judgment -->
- 回帰: MiAuth・トークン直入力・visitor・マルチアカウント切替（Plan 0005 の E2E 範囲）

## 破壊的変更の許容範囲

- 既存台帳エントリの形式拡張（tokenKind フィールド追加)は後方互換で行う（無印 = 種別不明として扱う）
- ランチャ UI の並び替えは可（オーナー確認後）

## 要オーナー確認

1. 項目3 の UI 方針（MiAuth 主ボタンとの並び・通知可否の注記の出し方）
2. パスキー/2FA ユーザーへの案内文言（項目1 の検証結果が出てから）

## 完了条件

- [x] ネイティブトークンの取得経路が成立する（項目1: ブラウザ fetch は No-Go →
      CapacitorHttp 方式に転換し、シミュレータ E2E で実証。2026-12-01）
- [x] パスワードログインのアカウントが台帳に保存され、ランチャから再ブートできる
      （シミュレータで pushtest01 のログイン → TL ブート → ランチャ再表示を確認)
- [x] native トークンのアカウントで sw/register が成功する（シミュレータ E2E。
      dev1 サーバー側の登録を show-registration で確認。FCM 配送はシミュレータの
      APNs 制約で不可 — 中継が UNREGISTERED を検知し購読を自動削除する設計どおりの挙動）
- [x] 実機で通知が受信できる <!-- human-judgment -->
      （2026-12-01 21:53、オーナー確認「おっ、きたきた」。TestFlight ビルド 2.0.0 (5)・
      misskey.systems・パスワードログイン経由。中継ログに POST /push Ok の一次記録）
- [x] miauth のアカウントは購読を試みず、「通知オフ」表示が出る。manual は試行し
      403 検出で恒久スキップ + 「通知オフ」表示（設計判断 — 項目2 参照）
- [x] Web ランチャの回帰スモーク（要素・確認コード欄の出し分け・コンソールエラー無し）。
      MiAuth のフル E2E は変更が引数追加のみ（低リスク）のため再実行せず、既存の
      Playwright E2E 実績（508239de67）に依拠する

## AI 実装時間見積もり

1セッション（項目1 の検証スパイクが最大の不確実性。パスキー非対応が確定した場合の
UX 設計はオーナー確認を挟むため、2セッションに分かれる可能性あり）

## 備考

- 当初フォールバック候補だった Aria 方式（Scratchpad 手動実行）は、CapacitorHttp 方式の
  採用により不要になった
- 本 Plan の作業中、ios/ と www/ は他セッション（TestFlight ビルド 4）が触っているため、
  着手時は worktree か担当分けに注意する（実施時は担当分けで回避した）
