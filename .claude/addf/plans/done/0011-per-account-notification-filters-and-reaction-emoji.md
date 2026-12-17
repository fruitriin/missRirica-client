# Plan 0011: 通知のアカウント別制御とリアクション絵文字の通知反映

## 実装状況: ほぼ完了（2026-12-02）— relay（フィルタ・PATCH・文面スタイル・絵文字/添付画像）、シェル UI、iOS NSE（添付画像 + 通信通知で送り主のアバターをアイコン位置に表示）を実装し、relay はデプロイ済み、iOS 実機（本番 misskey.systems）で確認。TestFlight ビルド 14 に収録。残: ビルド 14 での実機確認、Android 実機での通知画像確認（Q5 は NSE を含める形で決着）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: Android 実機での通知画像の確認は**行き先未定**

> 出典: オーナー指示（2026-12-01、「アカウントごとの通知の有効無効、どの通知を受信するかを
> 制御したい」「リアクションされたときに通知としてそのリアクションを通知のアイコンまたは
> 添付画像として採用したい」）

## 関連 Plan・ドキュメント

- [Plan 0003](0003-push-notification-design.md) — WebPush→FCM 中継の設計（relay/ の成立経緯）
- [Plan 0008](0008-native-session-login.md) — ネイティブセッションログインと push 購読の配線
- [Plan 0010](../0010-variant-telemetry-and-update-tickets.md) — relay への相乗り変更がある場合は干渉に注意

## 目的

1. **アカウントごとの通知制御**: アカウント（= relay 購読）単位で通知のオン/オフと、
   受信する通知種別（メンション・返信・リノート・リアクション・フォロー等）を選べるようにする
2. **リアクション絵文字の通知反映**: リアクション通知で、そのリアクション絵文字を
   通知のアイコンまたは添付画像として表示する

## 設計の要点

### 項目1: relay の配送時フィルタ（②の本体）

通知の抑制はクライアント側では成立しない（FCM の notification ペイロードは OS が直接表示し、
iOS では Notification Service Extension なしに破棄できない）ため、**relay の配送時に行う**。

- `Subscription` レコードに設定を追加: `filters?: { enabled: boolean; types?: string[] }`
  （`types` 省略時は全種別。既存レコードは filters なし = 全部通す後方互換）
- 設定 API を追加: `PATCH /subscriptions/:id`（認証は既存の `X-Delete-Token` を流用。
  購読作成者だけが変更できる）
- `/push/:id` の配送時: 復号済みペイロードの `body.type` を見て、`enabled: false` または
  `types` に含まれない種別は **Misskey へは成功で応答しつつ FCM 送信をスキップ**する
  （Misskey 側の購読を壊さない。通知オフでも購読は維持し、再オンで即復帰できる）
- `readAllNotifications` 等の通知以外のイベント（`parsed.type !== 'notification'`）は
  フィルタ対象外として従来どおり通す

### 項目2: シェルの設定 UI（アカウント別）

- ランチャのアカウント一覧の各行に通知設定の入口を置く（例: ベルアイコン →
  種別チェックボックスのパネル）
- 設定の正は relay 側（KV）。シェルは entry に保持済みの購読 id + deleteToken で
  PATCH し、ローカルにも表示用のコピーを保存する
- パスワードログイン以外（MiAuth・手動トークン）のアカウントは購読が無いので、
  設定 UI は「通知は利用できません」の表示に倒す

### 項目3: リアクション絵文字の画像解決（relay）

- ペイロードの `body.reaction` は Unicode 絵文字（`👍`）またはカスタム絵文字（`:name@.:` /
  `:name@host:`）形式
- **カスタム絵文字**: 通知ペイロード自体に URL は入っていないため、relay が
  `{instanceUrl}/api/emoji?name=<name>` で解決する（公開 API・認証不要。ホスト付きは
  `name@host` のまま渡す）。失敗時は画像なしで従来表示に倒す
- **Unicode 絵文字**: コードポイントから twemoji の公開 CDN URL（jsDelivr）を組み立てる
- 解決した URL は KV に短期キャッシュ（例: `emoji:<instance>:<name>` を 1 日）して
  通知のたびの往復を避ける

### 項目4: FCM / OS 側の画像表示

- **Android**: `message.android.notification.image` に URL を設定するだけで大きい画像として出る
- **iOS**: 画像添付には **Notification Service Extension（NSE）の新規ターゲット追加**が必要。
  relay は `apns.payload.aps.mutable-content: 1` と `fcm_options.image` を設定し、
  NSE が画像をダウンロードして添付する（Swift 数十行）。
  - NSE 追加は Xcode プロジェクト・署名（App Groups 不要、Bundle ID は `<app>.nse` 等）・
    fastlane のプロファイル取得に影響するため、ビルドレーンの再検証を含める
  - 「アイコンとして」は iOS では通知アイコン差し替え不可のため、**添付画像**として扱う
    （Android は largeIcon 相当に image を使う）

### 項目5: 通知アイコンのアバター化（オーナー指示 2026-12-02）

> **実装状況（2026-12-02 夕）**: 実装済み・実機での表示確認待ち。relay は data に
> ririca_image / ririca_sender_id / ririca_sender_name / ririca_sender_avatar を載せ、送り主が
> いれば mutable-content を立てる（「内容を伏せる」設定では送り主も画像も送らない）。
> NotificationService 拡張が添付画像（SVG は不可なので twemoji の PNG のみ）と
> INSendMessageIntent による通信通知（表示名 = relay が組んだタイトル）を作る。本体に通信通知の
> 権限と NSUserActivityTypes。開発署名は自動署名で通過、fastlane に拡張のプロファイルを追加。
> simctl push では拡張が動かず、シミュレータは検証不能だった

- **relay（実装済み）**: メンション・返信・フォロー等、相手ユーザーのいる通知は
  `body.user.avatarUrl` を FCM の image に設定する（リアクションは従来どおり絵文字画像）。
  Android は FCM の image が通知サムネイルとして出るため relay デプロイだけで効く
- **iOS（NSE 必須 — 本件要望により Q5 は「含める」が確定的）**:
  1. NSE の添付画像として右側サムネイル表示（最小）
  2. **Communication Notifications**（INSendMessageIntent + entitlement
     `com.apple.developer.usernotifications.communication`）で、アプリアイコンの位置に
     相手のアバターを出す（目標形）。NSE 内で intent を donate して
     `content.updating(from:)` で差し替える

### 項目6: 通知の表示スタイル選択（オーナー要件更新 2026-12-02 — 3軸の組み立て式に変更）

固定3択ではなく、**3つの直交した設定**で文面を組み立てる（オーナー要望:
名前からカスタム絵文字を除去するオプション、タイトルにサーバー名/ユーザー名の選択、
それに伴う本文への「玉突き」の明示的な制御）。

- 購読レコードに `style` を追加し、PATCH（filters と同経路）で更新する:
  - `style.title`: `'user'`（相手の名前、現状） / `'server'`（サーバー名） / `'app'`（「MissRirica」のみ）
  - `style.detail`: `'full'`（本文まで） / `'name'`（相手まで） / `'none'`（種別も内容も伏せる）
  - `style.stripName`: true で表示名から `:emoji:` コードを除去（リアクション文面中の
    `:name@host:` コードも除去対象。Unicode 絵文字は残す）
  - `style.serverName`: シェルが台帳の instanceName を送る（未設定時は instanceUrl のホスト名）
- **玉突きの対応表**（whoPhrase =「リンさんからのメンション」等、noteText = 本文/CW 注記）:

  | title \ detail | full | name | none |
  |---|---|---|---|
  | user（タイトル=whoPhrase） | 本文=noteText | 本文=空 | 本文=空 |
  | server（タイトル=サーバー名） | 本文=whoPhrase + noteText | 本文=whoPhrase | 本文=「新しい通知」 |
  | app（タイトル=MissRirica） | 本文=whoPhrase + noteText | 本文=whoPhrase | 本文=「新しい通知があります」 |

  既定は `{ title: 'user', detail: 'full', stripName: false }`（現状の挙動と同一）
- 追加（オーナー要望 2026-12-02 夕）: `title: 'self'`（自分の名前とサーバー名を併記。
  「リン（みすてむず）」。玉突きは server と同じ）、`preferShortName`（/api/meta の shortName が
  設定されていればサーバー名の代わりに使う）、添付ファイルを本文末尾に「📎n」・本文が無ければ
  「📎 ファイル n 件」。自分の名前・略称はシェルが style に入れて送る。
  文面の一覧確認は relay/tools の通知文面シミュレータ（CLAUDE.repo.md 参照）
- シェルの通知設定パネル（詳細折りたたみ内）に select 2つ + checkbox 1つを追加し、
  変更即 PATCH（filters と同じ保存フロー）

## 影響範囲

- `relay/src/`（index.ts: PATCH ルートと配送時フィルタ、fcm.ts: image 対応、webpush.ts: 変更なし）
- `relay/test/`（フィルタ判定・絵文字 URL 解決のユニットテスト追加）
- `src/shell/launcher.js` / `index.html` / `launcher.css`（アカウント別の通知設定 UI）
- `ios/App/`（NSE ターゲット追加、fastlane のプロファイル対応）
- `android/`（変更なしの見込み。image 表示の実機確認のみ）

## テスト方針

- relay: `cd relay && npm test` にフィルタ・絵文字解決のケースを追加（配送スキップ時に
  Misskey へ 201 を返すこと、未知種別・filters なしレコードの素通し、emoji API 失敗時の退避）
- E2E: dev1（MISTEMS）で pushtest01 に対しリアクション → (a) 種別フィルタで落ちること、
  (b) フィルタ解除で届き、カスタム絵文字画像が付くこと。Android エミュレータ →
  iOS 実機（TestFlight）の順
- iOS NSE は TestFlight ビルドでの実機確認が必須（human-judgment）

## 破壊的変更の許容範囲

- KV の Subscription レコードへのフィールド追加（後方互換・マイグレーション不要）
- FCM メッセージ形式の変更（image / mutable-content 追加）。旧アプリは notification の
  title/body だけを使うため影響なし

## 要オーナー確認

1. **既定値**: 新規ログイン時の通知はすべてオンで開始、で良いか
2. **種別の粒度**: Misskey の通知種別のうち UI に出す区分（メンション / 返信 / 引用 /
   リノート / リアクション / フォロー系 / その他、の 7 区分を想定）
3. **iOS の NSE 追加**を本 Plan に含めて良いか（署名・配布レーンに手が入る。
   含めない場合、iOS は画像なし・Android のみ画像ありで先行する）

## 完了条件

- [x] relay で購読単位の通知オン/オフ・種別フィルタが効く（テスト含む）
- [x] シェルのアカウント一覧から設定を変更でき、relay に反映される
- [ ] リアクション通知にカスタム絵文字 / Unicode 絵文字の画像が付く（Android 実機または
  エミュレータで確認。iOS は NSE の扱いのオーナー回答に従う）
  - iOS: 2026-12-02 実機で確認済み（カスタム絵文字の WebP を NSE で PNG 化して添付）
  - Android: 未確認
- [x] relay のテストが通り、デプロイ済み（2026-12-02 時点 60 件、Version e7c0e4c0）

## AI 実装時間見積もり

2 セッション（relay フィルタ + シェル UI で 1、絵文字画像 + OS 側確認で 1）。
iOS NSE を含める場合は配布レーン検証で +1 セッション。
