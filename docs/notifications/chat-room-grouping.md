# iOS でチャットルームの通知が送った人ごとに扱われる件

2026-12-20 調査。コードは変えていません（読むだけの調査）。
対象はブランチ 2.0 の relay（`relay/src/fcm.ts`・`relay/src/index.ts`）、通知サービス拡張（`ios/App/NotificationService/NotificationService.swift`）、
Misskey 本体のチャットの push（submodule `misskey/` の `packages/backend/src/core/ChatService.ts`・`ChatEntityService.ts`・`packages/sw/src/scripts/create-notification.ts`）です。

発端は Progress.md の 2026-12-06 16:00 の日記にある「iOS のルームのチャットは送信者ごとに束ねられる（NSE の conversationIdentifier。ストアで直す）」という記録です。
この文書では、コードから言えることと、実機で確かめていない推測を分けて書きます。

## 要点

- 通知サービス拡張（以下 NSE）は、送り主のある通知をすべて「送り主との 1 対 1 の会話」として iOS に渡しています。`conversationIdentifier` は送り主のユーザー id で、ルーム名（グループ名）もほかの参加者も渡していません。
  そのため iOS から見ると、ルームの発言は「A さんとの個別の会話」、「B さんとの個別の会話」に分かれます。
- 一方で relay は、通知センターの束（`aps.thread-id`）をルームごとに付けています（2026-12-06 の c331f6a28b から）。Apple の技術者はフォーラムで「通知センターの束を決めるのは thread-id」と答えています。
  そのため、通知センターでの束がルームごとになっているのか、日記のとおり送った人ごとに分かれているのかは、**実機で確かめないと分かりません**。日記の記録が実機で観察したものなのか、コードを読んでの見立てなのかは、記録からは読み取れません。
- 束がどちらであっても、「会話」として iOS に渡している単位が送り主になっていることは、コードから確かです。これが集中モードの通過、通知の要約、Siri や共有シートの提案、通知の見た目（グループ名・グループのアイコン）に影響します。
- 直すには、relay がルームの id・ルーム名を NSE に渡し、NSE がルームなら `conversationIdentifier` をルームにして `speakableGroupName` にルーム名を入れる形にします。relay の変更はデプロイで済みます。NSE はネイティブのコードなので、ストアの版でしか配れません。

## 1. 今どうなっているか

### Misskey が送るもの

1 対 1 もルームも、push の種類は同じ `newChatMessage` です。中身は `ChatEntityService.packMessageDetailed` で作られます。

| 項目 | 1 対 1 | ルーム |
|---|---|---|
| 送る相手 | 受け取った人 | ルームの参加者のうち送った本人以外（ミュート中の人は除く） |
| 送るきっかけ | 3 秒たっても未読のとき | 同じく 3 秒たっても未読のとき（参加者ごとに判定する） |
| `fromUser`・`fromUserId` | 送った人 | 送った人 |
| `toUserId`・`toUser` | 受け取った人 | なし |
| `toRoomId`・`toRoom` | なし | ルームの id と、`name`・`description`・`owner` など |
| `text`・`file` | 本文・添付 1 件 | 本文・添付 1 件 |

ルームの参加者の一覧と、ルームのアイコンは payload に入っていません。

本家の PWA（`create-notification.ts`）は、ルームなら見出しを「ルーム名: 送った人: 本文」にし、`tag: chat:room:<ルーム id>` と `renotify: true` で同じルームの通知を最新の 1 件に置き換えます。
1 対 1 は `tag: chat:user:<送った人の id>` です。

### relay が組み立てて送るもの

`relay/src/fcm.ts` の `sendToFcm` が FCM に送るメッセージの中身は次のとおりです（文面スタイルが既定の「タイトル = 相手」「内容 = 本文まで」の場合）。

| 項目 | 1 対 1 | ルーム | 出どころ |
|---|---|---|---|
| タイトル | 「A からのチャット」 | 「A からのチャット（ルーム名）」 | `chatPhrase`（198〜208 行目）。ルーム名は 32 字で切る |
| 本文 | 本文（120 字まで）、添付があれば 📎 | 同じ | `summarizeText` |
| `aps.thread-id`・Android の `notification.tag` | `<購読 id の先頭 8 字>:chat:user:<送った人の id>` | `<購読 id の先頭 8 字>:chat:room:<ルーム id>` | `notificationGroupKey`（291〜317 行目） |
| `ririca_sender_id`・`ririca_sender_name`・`ririca_sender_avatar` | 送った人 | 送った人 | `extractSender` |
| `ririca_image` | 添付の画像、無ければ送った人のアバター | 同じ | `emoji.ts` の `resolveNotificationImage` |
| `ririca_open` | `/chat/user/<送った人の id>` | `/chat/room/<ルーム id>` | `open.ts` |
| `aps.mutable-content` | 1（送り主か画像があるとき） | 同じ | `buildApnsConfig`（403〜415 行目） |

ルームかどうか、ルーム名、ルームの id は、タイトルの文字列と `thread-id` の中にしか入っていません。NSE が読めるキーとしては渡していません。

文面スタイルの「内容を伏せる」（`detail: 'none'`）のときは、relay が送り主と画像を送りません（`index.ts` 271〜273 行目）。このとき NSE は何もせず、ふつうの通知のまま出ます。

### NSE がしていること

`NotificationService.swift` の 67〜111 行目は、`ririca_sender_id` と `ririca_sender_name` があれば、**通知の種類を問わず**次の形の通信通知（Communication Notification）にします。

```swift
let sender = INPerson(
	personHandle: INPersonHandle(value: senderID, type: .unknown),
	nameComponents: nil,
	displayName: displayName,          // 通知のタイトル（relay が組み立てた文面）
	image: avatar,
	contactIdentifier: nil,
	customIdentifier: senderID
)
let intent = INSendMessageIntent(
	recipients: nil,                    // ほかの参加者なし
	outgoingMessageType: .outgoingMessageText,
	content: content.body,
	speakableGroupName: nil,            // グループ名なし
	conversationIdentifier: senderID,   // 会話 = 送った人
	serviceName: nil,
	sender: sender,
	attachments: nil
)
```

このあと `interaction.donate()` で寄贈し、`content.updating(from: intent)` で差し替えます。`threadIdentifier` は NSE では触っていないので、relay の `thread-id` が `updating(from:)` のあとも残るかどうかは iOS の実装しだいです。

### その結果どう見えるか

**コードから言えること**

- ルームの発言も 1 対 1 も、iOS には「送った人との 1 対 1 の会話」として渡っている。Apple の文書では、`recipients` が空で `speakableGroupName` も無い intent は個別のメッセージの形である
- ルームの発言の `conversationIdentifier` は送った人ごとに違う。同じルームでも、A さんの発言と B さんの発言は別の会話になる
- 同じ人からの 1 対 1 のチャット、その人のルームでの発言、その人からのリアクション・メンション・返信は、すべて同じ `conversationIdentifier`（その人の id）になる
- `conversationIdentifier` には購読（どのアカウント宛てか）が入っていない。同じサーバーの 2 つのアカウントに同じ人から届いた通知は、同じ会話になる（`thread-id` のほうは購読の先頭 8 字で分けている）
- グループ名とグループのアイコンを渡していないので、通信通知のグループの表示（グループ名を見出しにし、送った人を添える形）にはならない。ルーム名が見えるのは、relay がタイトルの文字列に「（ルーム名）」を埋め込み、それを NSE が送った人の表示名にしているからである
- そのため、文面スタイルのタイトルを「サーバー名」「自分の名前」などにしていると、送った人の表示名はその文字列になり、ルーム名は本文側（内容が「本文まで」か「相手まで」のとき）にしか出ない
- アイコンの位置には送った人のアバターが出る

**推測（実機で確かめていないこと）**

- 通知センター・ロック画面の束: relay の `thread-id` が効いていれば、束はルームごとになる。ただし、束の見出しやアイコンは最後に届いた発言の送り主（その人の名前とアバター）になる見込みである。
  `updating(from:)` が `threadIdentifier` を `conversationIdentifier` から作り直す実装なら、日記のとおり送った人ごとに束が分かれる。どちらなのかは Apple の文書に書かれておらず、確かめた記録もない
- 2026-12-06 の日記の観察が、thread-id を付けた relay（c331f6a28b、同じ日にデプロイ）より前のものだった可能性もある

## 2. 何が問題か・何を懸念しているか

### 利用者から見て

1. **どのルームの発言なのかが分かりにくい**。グループ名の表示にならないので、タイトルの文字列に頼っている。文面スタイルによってはルーム名が見出しから消える
2. **同じルームの通知がまとまらない、または見出しが人ごとに変わる**。束が送った人ごとなら、ルームが盛り上がるほど束が人数分に散らばる。束がルームごとでも、見出しとアイコンは送った人の顔になり、ルームの通知だと分かりにくい
3. **1 対 1 とルームの区別がつきにくい**。同じ人の 1 対 1 のチャットとルームでの発言が、同じ会話として扱われる
4. **複数アカウントで混ざる**。同じサーバーの 2 つのアカウントに同じ人から届くと、同じ会話になる

### システムの機能への影響（懸念）

通信通知は、`conversationIdentifier` と送った人を手がかりに、iOS のいくつかの機能が動きます。今の渡し方だと次のことが起こりうる、と見ています（どれも実機では確かめていません）。

- **集中モード**: 集中モードで「A さんを許可」していると、A さんのルームでの発言や A さんからのリアクションも、A さんとの個別の会話として通り抜ける可能性がある。逆にルームを許可する手段がない
- **時刻指定の要約**: 通信通知は既定で時刻指定の要約に入らずに届く。NSE は送り主のある通知をすべて通信通知にしているので、リアクションやリノートも要約に入らずに届く（これはルームに限らない、今の作りの性質である）
- **通知の要約（Apple Intelligence）**: 会話の単位で要約されるなら、ルームの発言が人ごとに分かれて要約されたり、その人の 1 対 1 のチャットと混ざって要約されたりするおそれがある
- **Siri と共有シートの提案**: 寄贈した会話が「A さん」との会話として学習される。表示名に通知のタイトル（「A からのリアクション 👍」など）をそのまま渡しているので、提案に不自然な名前で出るおそれがある。共有シートの会話の提案は MissRirica の共有拡張が会話を受け付けていないので出ない見込みだが、確かめていない

### Android との比べ

Android には NSE にあたる仕組みを入れておらず、FCM の通知をシステムがそのまま出しています（`MessagingStyle` などの独自の組み立てはしていない）。

| 項目 | iOS | Android |
|---|---|---|
| まとめる単位 | `thread-id` はルームごと。会話（通信通知）は送った人ごと | `notification.tag` がルームごと |
| 同じルームの次の通知 | 束に加わる（置き換えない） | 同じ tag の通知を**置き換える**（最新の 1 件だけ残る。本家 PWA の `renotify` と同じ） |
| 見出し | タイトル（「A からのチャット（ルーム名）」）を送った人の表示名として出す | タイトルをそのまま出す |
| アイコン | 送った人のアバター（通信通知） | アプリのアイコン。画像は添付か送った人のアバターを大きな画像として出す |

Android は送った人ごとに散らばることはありませんが、同じルームの前の通知が消えます。PWA と同じふるまいなので、今のところ問題としては扱っていません。

## 3. 直し方の案

### relay（デプロイで済む）

`sendToFcm` の `data` に、NSE が読むキーを足します。古い NSE は知らないキーを読まないので、relay を先にデプロイしても今の表示は変わりません。

| キー | 中身 | 例 |
|---|---|---|
| `ririca_conversation` | 会話の id。今の `notificationGroupKey` の値（購読の先頭 8 字を含む）をそのまま使う | `a1b2c3d4:chat:room:9xyz…` |
| `ririca_group_name` | ルーム名（`shortName` で 32 字に切り、`stripName` ならカスタム絵文字を外す）。1 対 1 では付けない | `雑談部屋` |

- 「内容を伏せる」のときは、送り主と同じくどちらも送らない（ルーム名もロック画面に出したくない情報のため）
- チャット以外の通知（メンション・リアクションなど）にも `ririca_conversation` を付けるかは、下の「決めること」による。付けるなら `<購読の先頭 8 字>:user:<送った人の id>` のように購読で分ける
- 大きさ: 足すのは 100〜150 バイトほどである。`PAYLOAD_DATA_BUDGET`（2,500 バイト）で生の payload を切り詰めたあとも 1.5KB ほど空けてあるので、APNs の 4KB には収まる見込みである。テスト（`relay/test/fcm.test.ts`）で、長いルーム名・長い本文のときの大きさを確かめる
- 通知文面シミュレータ（`npm run preview:notify`）に、ルームのチャットで足したキーを表示する欄を足すと、文面と一緒に確かめられる

### NSE（ストアの版で配る）

`ririca_conversation` があればそれを使い、無ければ今の動き（送った人の id）に戻します。

1. `conversationIdentifier` を `ririca_conversation` にする。1 対 1 は `…:chat:user:<id>`、ルームは `…:chat:room:<id>` になり、`thread-id` と同じ単位になる
2. ルーム（`ririca_group_name` がある）なら、`speakableGroupName` に `INSpeakableString(spokenPhrase: ルーム名)` を入れる
3. ルームなら `recipients` にほかの参加者を入れる。Apple の文書では、グループの会話は `recipients` に自分と送り主以外の参加者を入れる。フォーラムでは「`recipients` が 2 人以上でないとグループ名が出なかった」という報告がある。
   Misskey の payload には参加者の一覧が無く、relay はトークンを持たないので取りに行けない。そのため、ルームを表す仮の `INPerson`（handle をルーム id にしたもの）を 1 人入れる形になる。仮の参加者で足りるか、`INSendMessageIntentDonationMetadata.recipientCount` を併せて指定する必要があるかは、実機で確かめる
4. グループのアイコンは `intent.setImage(_, forParameterNamed: \.speakableGroupName)` で付ける。Misskey のルームにはアイコンが無いので、付けない（iOS が参加者からまとめた表示にする）か、サーバーのアイコンを使うかを決める
5. ルームのときは、`INPerson` の表示名を通知のタイトルではなく送った人の名前（`ririca_sender_name`）にする。グループの通信通知では、iOS がグループ名を見出しにし、送った人の名前を添えて出すためである
6. 念のため、`updating(from:)` の前後で `threadIdentifier` を `ririca_conversation` にそろえる（差し替えで上書きされる場合に備える）

5 は文面スタイルとぶつかります。タイトルを「サーバー名」「自分の名前」にしている人も、ルームではグループ名が見出しになります。

### 決めること（オーナー）

- チャット以外の通知（リアクション・メンションなど）も、今のまま通信通知にするか。通信通知のままだと、時刻指定の要約や集中モードを通り抜ける。チャット・メンション・返信だけを通信通知にし、リアクション・リノート・フォローは送り主のアバターを添付画像で出すだけにする案もある
- ルームのアイコンを付けないか、サーバーのアイコンにするか
- ルームのときに文面スタイルのタイトルより iOS のグループ表示を優先してよいか

### 配り方

- relay は先にデプロイしてよい（足すキーは古い NSE には無害）
- NSE の変更はネイティブのコードなので OTA では配れない。次のストアの版に入れる（`/store-release` の段 0 で洗い出す候補）
- relay が古いまま新しい NSE が動いても、キーが無ければ今の動きに戻るので壊れない

## 4. 確かめ方

**実機が必要です。** knowhow（`push-delivery-debugging-and-sentry.md`）のとおり、`xcrun simctl push` では NSE が呼ばれず、シミュレータには実配送も届きませんでした。dev1 は VAPID の subject が http のため、実際の push の E2E ができません。

1. 本番のサーバー（misskey.systems など）に試験用のアカウントを 3 つ用意し、受け取る側を含めた 3 人以上のルームを作る
2. iPhone に、変更前のストアの版（今の動きを記録するため）と、変更後のデバッグ直送のビルド（CLAUDE.repo.md の「iOS 実機へのデバッグ直送」）を順に入れる
3. 受け取る側のアカウントは、ほかの端末やブラウザで開いておかない（チャットは 3 秒、通知は 2 秒のあいだに既読になると push が送られない）。アプリは裏に回しておく
4. relay の `npx wrangler tail --format pretty`（relay ディレクトリで実行する）と、`idevicesyslog -u <UDID>`（`-m` で絞らない）を同時に取る
5. 次の順に送り、通知センター・ロック画面を撮る
   - ルームで A さんが 2 回、B さんが 2 回発言する（束の単位、見出し、グループ名、アイコン）
   - A さんから 1 対 1 のチャットを送る（ルームの束と分かれるか）
   - A さんから受け取る側のノートにリアクションする（A さんとの会話に混ざるか）
   - 同じサーバーの別のアカウントを台帳に入れ、両方に A さんから送る（アカウントで分かれるか）
6. 文面スタイルのタイトルを「相手」「サーバー名」に切り替えて、5 のルームの発言を見直す
7. 集中モードで A さんだけを許可し、ルームでの A さんの発言・リアクションが通り抜けるかを見る（集中モードの懸念の確認）

変更前の 5 の結果で、日記の「送った人ごとに束ねられる」が本当に起きているかも分かります。起きていなければ、直す目的は束ではなく、グループ名の表示と会話の単位（集中モード・要約・複数アカウント）になります。

## 参照

- Apple: [Implementing communication notifications](https://developer.apple.com/documentation/usernotifications/implementing-communication-notifications)（グループの会話は `recipients` にほかの参加者を入れ、`speakableGroupName` と `setImage(_:forParameterNamed:)` でグループ名とアイコンを付ける。会話ごとに同じ `conversationIdentifier` を使う）
- Apple Developer Forums: [Communication Notifications not grouping notifications by conversation](https://developer.apple.com/forums/thread/757668)（Apple の技術者の回答: 通知センターの束は `aps` の `thread-id` で決まり、`conversationIdentifier` はアプリの画面で使うもの）
- Apple Developer Forums: [How to show group name in the subtitle of the Communication Notification?](https://developer.apple.com/forums/thread/691953)（`recipients` が 2 人以上、グループのアイコンは `\.speakableGroupName` に付ける、という回答）
- コミット: 7262f4b006（NSE の通信通知、2026-12-02）、c331f6a28b（relay のチャット・アンテナの文面と thread-id・tag、2026-12-06）
- knowhow: `.claude/addf/knowhow/push-delivery-debugging-and-sentry.md`
