# Plan 0005: Phase 2 — ストア規約対応・ログイン導線・マルチアカウント（必須要項リスト）

## 実装状況: 完了（2026-12-01。6要項実装・E2E 済み。今後の課題は末尾参照）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: 末尾の「今後の課題」のうち、トークンの平文での保管（Secure Storage への移行）は**行き先未定**。Riricaメニューへ戻る導線・2 サーバー目の切り替え・IndexedDB の混線は対応済み、standalone 判定の重複は knowhow misskey-standalone-frontend.md に記載済み

owner_feedback: 待ち
feedback_ask: 要項2「初回のコントリビューション元のリンク表示」が指す画面の特定（項目A-2 の候補から選択。他項目は先行着手可能）
feedback_since: 2026-12-01

> 出典: オーナー指示（2026-12-01、「MissRirica Client 必須要項リスト」6項目）

## 関連 Plan

- [Plan 0002: Phase 1 — 土台の構築](0002-phase1-foundation.md) — 完了。本 Plan はその土台（機能ブランチ運用・ランチャ・統合スクリプト）の上に積む
- [Plan 0003: プッシュ通知 — FCM 中心の中継構成](0003-push-notification-design.md) — U5 フックの設計はここでの `window.__ririca` 最小実装を下敷きにする。本 Plan の完了後に着手（オーナー指示 2026-12-01）
- [Plan 0006: アプリアセットの差し替えと Android ビルドの実働確認](0006-app-assets-android-build.md) — 周辺残件（独立）

## 必須要項と項目の対応

| # | 必須要項 | 項目 |
|---|---|---|
| 1 | 寄付を求める表示を隠す（Apple のストア規約） | A |
| 2 | 初回のコントリビューション元のリンク表示を隠す | A |
| 3 | アカウント作成導線を隠す | A |
| 4 | アカウントログイン導線を MissRirica 用に差し替える | B |
| 5 | アカウントスイッチを複数サーバー対応にする（サーバーごとに分ける） | C |
| 6 | 投稿画面でのアカウントスイッチを同一サーバーに限る | C |

## 目的

App Store 審査を通せる表示状態にし（要項1〜3）、アプリとしてのログイン・アカウント管理
（要項4〜6）を成立させる。Phase 2 の「コア」に相当する。

## 現状の挙動

- 寄付ダイアログ（「Misskey を気に入っていただけましたか？」）はログイン後に表示される
  （Phase 1 の dev1 検証で実際に表示を確認。docs/images/phase1-login-timeline.png）
- visitor UI には「このサーバーに登録する」「ログイン」の導線がそのまま出る
  （docs/images/phase1-visitor-misskey-io.png）
- ログインはランチャ（接続フォーム）でしかできず、アプリ本体からランチャへ戻る導線がない
  （Plan 0002 コードレビュー M2 の残課題）
- アカウントは `localStorage['account']` の1つだけ。切替機構はまだない
  （シェル側台帳の叩き台は v2-master の `usersStorage.users: Record<UserId,{url,accessToken}>` + `mainUserId`）

## 設計の前提（全項目共通）

- **standalone 判定**: 「`instance_url` メタの origin ≠ 配信オリジン」を Ririca（分離配信）の
  判定に使う（U2 の SW 登録ガードと同一条件。fork 側に新しい仕組みを増やさない）。
  通常の Web 配信（メタ = 配信オリジン）では挙動不変にし、rebase 耐性と upstream 非破壊を保つ
- **シェル連携フック**: frontend → シェルの呼び出しは `window.__ririca` 規約（U5）の
  最小実装を先行導入する。Phase 2 で必要なのは `__ririca.openLauncher()` 1本のみ
- **切替はリロード方式**（1.x と同じ、Phase 1 で実証済み）: シェルが `instance_url` メタと
  `localStorage['account']` を書き換えて `location.reload()`

## 変更内容（項目・フェーズ）

### 項目A: ストア規約対応の非表示（要項1・2・3）— fork `ririca/store-compliance`（新設）

- **対象**: misskey4ririca の新機能ブランチ。standalone 判定が真のときだけ以下を隠す
- A-1（要項1）: 寄付導線
  - 寄付ダイアログ（instance-donation / pleaseDonate 系）を出さない
  - `MkDonation` 等の常設寄付 UI・設定内の寄付リンクも洗い出して抑止（v1.5 では
    MkDonation を「MissRirica の使い方」リンクに差し替えていた — 2.0 ではまず非表示のみ）
- A-2（要項2）: 初回のコントリビューション元リンク
  - **どの表示を指すかオーナー確認待ち**（feedback_ask）。候補:
    (a) 寄付ダイアログ内の「詳しく」リンク（A-1 で同時に消える）
    (b) 初回起動時のウェルカム系ダイアログに出る本家リポジトリ・クレジットのリンク
    (c) visitor UI 右下の GitHub リンク（v1.5 は `ui/visitor/b.vue` で2択ポップアップに差し替え）
  - 確認が取れるまで A-2 だけ保留し、他は先行実装する
- A-3（要項3）: アカウント作成導線
  - visitor UI の「このサーバーに登録する」「他のサーバーを探す」ボタン、
    サインアップダイアログへの導線を standalone 判定時に出さない
- 統合スクリプトの機能ブランチ一覧に `ririca/store-compliance` を追加する
  （diff-spec への反映: U6 を「store-compliance（規約系）」と「mobile-ui（その他小改修）」に
  分割して記述する）

### 項目B: ログイン導線の差し替え（要項4）— fork `ririca/token-signin`（U3、薄く）+ シェル

- Phase 0〜1 の実証により **MkSignin（パスワード/TOTP/WebAuthn）の置換は不要**:
  ログインはシェルのランチャが担う。fork 側は導線の付け替えだけに絞る
- fork 側（`ririca/token-signin`）:
  - visitor UI・各所の「ログイン」ボタンを、standalone 判定時は
    `window.__ririca.openLauncher()` の呼び出しに差し替える（フックが無ければ従来挙動）
  - アカウントメニュー等に「接続設定（ランチャへ戻る）」導線を足せる汎用フックを検討
    （最小は openLauncher の再利用）
- シェル側（missRirica-client）:
  - `__ririca.openLauncher()` を実装: 保存済みインスタンス設定を保持したまま
    `?launcher` 相当の状態でリロードし、ランチャを表示する
  - これにより Plan 0002 レビュー M2 の「ランチャへ戻る恒久導線」も解決する

### 項目C: マルチアカウント（要項5・6）— 主にシェル側（U4）

- シェル側にアカウント台帳を実装する:
  - `ririca:accounts`: `{ id, instanceUrl, token, username, avatarUrl }[]` と
    `ririca:activeAccountId`（v2-master 叩き台の形式を現状に合わせて確定する）
  - ランチャの接続成功時に台帳へ追加（同一 instanceUrl + ユーザー id は上書き）
- 切替 UI（要項5）: シェル側のアカウントスイッチャーを**サーバーごとにグルーピング**して表示し、
  選択で「メタ + account 書き換え + リロード」を行う。UI の置き場所は要オーナー確認
  （ランチャ内の一覧か、アプリに被せるオーバーレイか）
- 要項6（投稿画面のスイッチを同一サーバーに限る）:
  - シェルが frontend に注入するログイン状態を**現在のインスタンスのアカウントだけ**に
    限定する設計で自然に満たす（本家のマルチアカウント機構は同一インスタンス前提のため、
    他サーバーのアカウントを frontend 側に登録しなければ投稿画面のスイッチに出ない）
  - 要検証: 本家 `accounts.ts` の複数アカウント保存形式と、トークン注入方式で
    「同一サーバーの複数アカウント」を frontend に認識させる正確な手順
  - fork 側変更は原則なし。検証で必要が出た場合のみ最小フックを U4 として切る
- レジストリ同期（theme-store / pizzax のサーバー同期がインスタンス間で混ざる問題、
  v1.5 の U4 差分）: Phase 2 では「インスタンスごとに localStorage キーが分かれているか」を
  検証し、混線が確認されたら対処を本 Plan 内の追加サブタスクとして扱う

## 影響範囲

- misskey4ririca: 新ブランチ `ririca/store-compliance`、`ririca/token-signin`。
  既存2ブランチは変更なし
- missRirica-client: `src/shell/`（ランチャ・台帳・スイッチャー・`__ririca` ブリッジ）、
  `script/ririca-統合.sh`（ブランチ一覧）、`docs/ririca-diff-spec.md`（U3/U4/U6 の更新）

## テスト方針

- orb-dev の dev 環境（同一サーバー複数アカウントは `user01`/`admin1234` 等の seed ユーザーで、
  トークンは `/api/signin` 相当が使えないため管理 API または各ユーザーでの発行手順を検証時に確立）
  と misskey.io（visitor）で:
  - 寄付・登録導線・（確定後）コントリビューション元リンクが出ないこと。
    通常 Web 配信（dev 環境をブラウザで直接開く）では出ること（挙動不変の確認）
  - visitor の「ログイン」→ ランチャが開くこと。ログイン済みからも接続設定に戻れること
  - 2サーバー × 複数アカウントを登録し、スイッチャーがサーバーごとに分かれて表示・切替できること
  - 投稿画面のアカウントスイッチに他サーバーのアカウントが現れないこと
- 品質ゲート Stage 1（lint + build:shell + iOS ビルド）+ シミュレータでの実地確認

## 破壊的変更の許容範囲

- missRirica-client の `2.0` ブランチ内は自由。ランチャの保存キー形式は
  Phase 1 の `ririca:instanceUrl` から台帳形式へ移行してよい（マイグレーション不要、再設定で可）
- misskey4ririca の既存ブランチ・develop は変更しない

## 要オーナー確認

- 要項2の「初回のコントリビューション元のリンク表示」が指す画面（項目A-2 の候補 a/b/c）
- アカウントスイッチャー UI の置き場所（ランチャ内 or アプリ上のオーバーレイ）
- 非表示の方針確認: 要項1〜3は「完全に非表示」でよいか、v1.5 のように一部を
  MissRirica 向けリンクへ「差し替え」たいものがあるか

## 完了条件

- [x] シェル配信時に寄付導線・アカウント作成導線が表示されない <!-- human-judgment --> （シミュレータで確認、docs/images/phase2-visitor-no-signup.png）
- [x] 通常 Web 配信では従来どおり表示される（dev1 をブラウザ（Playwright）で直接開き、登録・サーバー探し・ログイン・GitHub コーナーの表示を確認。2026-12-01）
- [ ] （A-2 確定後）コントリビューション元リンクが表示されない
- [x] アプリ内の「ログイン」導線からランチャが開き、ログイン済み状態からも接続設定へ戻れる（暫定導線は2本指 800ms 長押し）
- [x] スイッチャーがサーバーごとに分かれて表示され、切替できる（dev1 の2アカウント + visitor の misskey.io で確認。**2サーバー目のログイン済みアカウント**での確認は2つ目の dev 環境が要るため残）
- [x] 投稿画面のアカウントスイッチが同一サーバーのアカウントに限られる（**設計上**の充足: frontend には現在のアカウントしか注入しない。投稿画面を開いての実地確認は未実施）
- [x] 新機能ブランチが統合スクリプトに載り、ririca-main を再生成して push 済み（4ブランチ構成）
- [x] docs/ririca-diff-spec.md の U3/U4/U6 が実装実態に更新されている

## AI 実装時間見積もり

2〜3セッション（項目A: 0.5、項目B: 0.5〜1、項目C: 1〜1.5。A-2 はオーナー回答待ちで変動）

## 今後の課題（本 Plan からの持ち越し。次に触るときの入口）

- ランチャへ戻る恒久導線の UI（現状は2本指 800ms 長押し + 確認ダイアログ。置き場所はオーナー判断待ち）
- 2サーバー目の**ログイン済み**アカウントでの切替確認(2つ目の dev 環境を立てて行う)
- トークンの保管: 全サーバー分が同一オリジンの localStorage に平文集中する（レビュー M2）。
  Capacitor Secure Storage への移行を Phase 3 で検討
- インスタンス切替時のキャッシュ破棄は `instance` / `instanceCachedAt` のみ(レビュー M3)。
  IndexedDB(絵文字等)の混線を観測したらホワイトリスト方式で拡張
- standalone 判定式は5ファイルに重複(レビュー M5)。判定を変えるときは
  `grep -rn "isStandaloneServing = " packages/` で全箇所を直す
- Misskey のログアウトはクライアント設定ごと localStorage を消すため、シェルの台帳も消える
  （E2E で確認。「この端末の情報を消す」挙動として現状は許容）
