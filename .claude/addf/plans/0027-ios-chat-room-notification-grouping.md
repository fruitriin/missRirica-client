# Plan 0027: iOS のチャットルームの通知を、ルームの会話として扱う

## 実装状況: 凍結（2027-01-01 オーナー判断「計画の復活を指示するまで凍結」。2.0.7 にも入れない）

> 2026-12-20 起案時は「2.0.7 に混ぜる」だった。オーナーが復活を指示するまで着手しない

> 調査は [docs/notifications/chat-room-grouping.md](../../../docs/notifications/chat-room-grouping.md)（c981b29bd1）にある。
> NSE の変更はネイティブなので、ストアの版（2.0.7）で配る。relay の変更はデプロイだけで済む。

## 関連 Plan

- [Plan 0026: Android の OTA の差分のキャッシュの刈り込み](0026-android-ota-cache-pruning.md) — 同じ 2.0.7 に入れる候補。作業ブランチ release/2.0.7 を共有する
- [Plan 0011: 通知のアカウント別制御とリアクション絵文字](done/0011-per-account-notification-filters-and-reaction-emoji.md) — NSE（通信通知）を入れた Plan

## 現状の挙動

- NSE（ios/App/NotificationService/NotificationService.swift）は、送り主のある通知を種類に関係なく通信通知（INSendMessageIntent）にしている。
  `conversationIdentifier` は送り主の id、`speakableGroupName` と `recipients` は nil。そのため、ルームの発言も「送り主との 1 対 1 の会話」として扱われる
- relay は、ルームの通知の `aps.thread-id` と Android の tag をすでにルームごとにしている。ルームかどうか・ルーム名を NSE が読めるキーは送っていない
- 日記（2026-12-06）の「送った人ごとに束ねられる」は、実機では確かめていない

## 項目

1. 実機での確かめ（直す前）: 今のストアの版で 3 人以上のルームを作り、束の単位・1 対 1 との分かれ方・リアクション・複数アカウント・文面スタイル・集中モードを見る（手順はレポートの 4 章）
2. relay: data に `ririca_conversation`（今の notificationGroupKey の値）と `ririca_group_name`（ルーム名、32 字まで）を足す。「内容を伏せる」設定のときは送らない。古い NSE には影響しない
3. NSE: `conversationIdentifier` を `ririca_conversation` に、ルームなら `speakableGroupName` にルーム名、`recipients` にルームを表す INPerson。表示名を送り主の名前にし、threadIdentifier もそろえる。キーが無ければ今の動きに戻す
4. 実機で、変更前と変更後を同じ手順で比べる

## 要オーナー確認

1. リアクションなども通信通知（送り主のアバター）のままにするか
2. ルームの通知のアイコンを付けないか、サーバーのアイコンにするか
3. ルームでは、文面スタイルの設定より iOS のグループ表示を優先してよいか

## 完了条件

- [ ] 今のストアの版での見え方を実機で確かめ、記録した
- [ ] relay の変更をデプロイした（古い NSE で表示が変わらないことを確かめた）
- [ ] NSE の変更を release/2.0.7 に入れ、実機で、ルームの通知がルームの会話として扱われる
- [ ] 2.0.7 に入れて公開した <!-- human-judgment -->
