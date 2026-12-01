# Plan 0008: frontend 内ログイン（ネイティブセッション）対応 — push 通知の成立

## 実装状況: 未着手

owner_feedback: 待ち
feedback_ask: ランチャ上のログイン手段の並び（MiAuth 主ボタンとの関係）と通知可否の見せ方の方針確認
feedback_since: 2026-12-01

> 出典: オーナー指示（2026-12-01、「2 で計画書起こして」— 実機通知不通の調査報告の案2を採用）

## 関連 Plan・知見

- [Plan 0003: push 通知設計](0003-push-notification-design.md) — WebPush→FCM 中継（relay/）。
  本 Plan は中継の手前「購読登録が 403 で成立しない」問題を解く
- [Plan 0007: fastlane / TestFlight](0007-fastlane-testflight.md) — 実機検証の配布経路（完了）
- knowhow [webpush-fcm-relay.md](../knowhow/webpush-fcm-relay.md)「sw/register は 2023-12 以降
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

### 項目1: クロスオリジン signin の検証スパイク

- **対象**: 検証のみ（dev インスタンス + 必要なら misskey.systems で読み取り確認）
- standalone frontend（capacitor://localhost / https://localhost）から対象インスタンスへの
  通常ログイン（/api/signin-flow）が成立するかを確認する。1.x では成立していた（実績）が、
  現行版での CSRF・クッキー・CAPTCHA（インスタンス設定による）・2FA/パスキーの挙動を洗う
- パスキー（WebAuthn）は rpId がインスタンスドメインに紐づくため WebView オリジンでは
  動かない可能性が高い（要確認）。動かない場合の案内文言も検討する

### 項目2: frontend 内ログインの台帳取り込み

- **対象**: `src/shell/launcher.js`
- visitor（または新設の「ログインして接続」）で frontend を開き、frontend が
  localStorage 'account' に書いたネイティブトークンを、次のランチャ経由ブート時
  （または storage イベント検知時）に台帳エントリへ昇格させる。
  既存の EXPECT_ACCOUNT_KEY／migrateLegacy（Phase 1 形式の引き継ぎ）の機構を土台にする
- 取り込んだエントリに**トークン種別**（native / miauth / manual）を記録し、
  `ensurePushSubscription` は native のみ購読を試みる（AccessToken での 403 を
  毎回踏まないようにし、中継側の購読作成→即削除のゴミも出さない）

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

- [ ] standalone frontend からの通常ログインが成立する（項目1 の検証で Go 判定）
- [ ] frontend 内ログインのアカウントが台帳に取り込まれ、ランチャから再ブートできる
- [ ] native トークンのアカウントで sw/register が成功し、実機で通知が受信できる <!-- human-judgment -->
- [ ] miauth / manual のアカウントでは購読を試みず、通知不可の案内が出る
- [ ] Playwright E2E と既存ログイン経路の回帰が通る

## AI 実装時間見積もり

1セッション（項目1 の検証スパイクが最大の不確実性。パスキー非対応が確定した場合の
UX 設計はオーナー確認を挟むため、2セッションに分かれる可能性あり）

## 備考

- 項目1 で signin が成立しない場合のフォールバックは Aria 方式
  （frontend 内で `Mk:api('sw/register',…)` 相当を自動実行する — ただし我々は visitor ブートで
  frontend を動かせるので、Scratchpad のような手動コピペは不要にできる見込み）
- 本 Plan の作業中、ios/ と www/ は他セッション（TestFlight ビルド 4）が触っているため、
  着手時は worktree か担当分けに注意する
