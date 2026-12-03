---
title: Android エミュレータを adb で操作する（キーボードの罠・通知の検証・Firebase CLI）
created: 2026-12-03
last_verified: 2026-12-03
depends_on:
  - file: android/app/build.gradle
  - file: android/app/src/main/java/space/riinswork/missririca/MainActivity.java
status: active
---

# Android エミュレータを adb で操作する（キーボードの罠・通知の検証・Firebase CLI）

同じオーナーの wasurenainder（ネイティブ Android アプリ）で、Claude Code からエミュレータの E2E を回したときの
実測を MissRirica 向けに書き直したもの（2026-12-03 移植）。SDK ルートの不一致は
[capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md)、FCM 受信の基本は
[webpush-fcm-relay.md](webpush-fcm-relay.md) の「Android エミュレータでの E2E」が正。

## 発見した知見

### AVD のキーボード（MissRirica の AVD も該当）

- **`avdmanager` で作った AVD は `hw.keyboard=no`**（Android Studio で作ると yes）。このままだと
  Mac のキー入力がエミュレータに届かない。2026-12-03 時点で `missririca-dev` の
  `~/.android/avd/missririca-dev.avd/config.ini` も `hw.keyboard=no` だった。手で打つ必要が出たら
  `yes` にしてエミュレータを起動し直す（ホストのキー入力はウィンドウが前面のときだけ届くので、エージェントからは確かめられない）
- ソフトキーボードが出ないのは別の原因。`adb shell settings put secure show_ime_with_hard_keyboard 1` で出る。
  出ているかは入力欄をタップしてから `adb shell dumpsys input_method | grep -E "mInputShown|mIsInputViewShown"`
- `avdmanager create avd --device <機種>` は「Could not load devices from .../devices.xml」と失敗表示になるが、
  AVD 自体は既定の機種で作られる。紛らわしいので `--device` は付けない

### adb での操作

| やること | コマンド |
|---|---|
| アプリを起動 | `adb shell am start -n space.riinswork.missririca/.MainActivity`（`monkey` は起動しないことがある） |
| タップ / スワイプ | `adb shell input tap X Y` / `adb shell input swipe X1 Y1 X2 Y2 300` |
| 文字入力 | `adb shell input text "..."`（ASCII のみ。空白は `%s`。日本語は不可） |
| スクリーンショット | `adb exec-out screencap -p > out.png` |
| 通知シェードを開く | `adb shell cmd statusbar expand-notifications` |
| 通知の中身 | `adb shell dumpsys notification --noredact \| grep -E "pkg=\|android.title\|android.text"` |
| アプリのログ | `adb logcat -v time <Tag>:V "*:S"` |

- **通知の確認は `dumpsys notification` を先に使う**。タイトル・本文・アクション数が構造で取れるので、
  スクリーンショットを読むより確実でコンテキストも少ない。MissRirica では通知の文面スタイル
  （Plan 0011）や添付画像の有無の確認に使える
- **`input text` の直後に別のイベントを続けると入力が途中で切れる**（"zztest-0041" が "zztes" で切れた）。
  `sleep 1` を挟み、スクリーンショットで入力結果を確かめてから次へ進む
- **キーボードが開いたまま `input swipe` すると Gboard のグライド入力になり、入力欄に単語が混ざる**。
  スワイプの前に `adb shell input keyevent 4`（BACK）で閉じる（`keyevent 111`＝ESC では閉じないことがある）
- WebView の中身（MissRirica のシェルと Misskey frontend）は adb の座標操作で触れるが、要素の特定は
  `chrome://inspect` からの DevTools か、Web 版（Playwright）で同じ画面を開いて行うほうが早い

### システムイメージ

- wasurenainder は「FCM の受信には `google_apis_playstore` イメージが必須」と記録しているが、
  MissRirica では `google_apis`（android-35）で FCM トークンの取得と通知の受信ができている
  （webpush-fcm-relay.md）。受信できないときの次の一手として `google_apis_playstore` を試す。
  入っているかは `adb shell pm list packages | grep -E "gms|vending"`

### Firebase CLI で済むこと（Console を開く前に）

`npx -y firebase-tools@latest` で次ができる（wasurenainder で実測）。MissRirica は App Distribution の
配布で既に firebase CLI を使っている（CLAUDE.repo.md）。

| 作業 | コマンド |
|---|---|
| プロジェクト・アプリの確認 | `projects:list` / `apps:list --project missririca` |
| google-services.json の取得 | `apps:sdkconfig ANDROID <appId> --out <パス>`（手でダウンロードしなくてよい） |
| SHA-1 の登録と確認 | `apps:android:sha:create <appId> <sha1>` / `apps:android:sha:list <appId>` |

- `apps:android:sha:create` のログは `Creating Android SHA certificate undefined with ...` と出るが表示の不具合。
  `sha:list` で登録を確かめれば正常
- MissRirica には大文字の `missRirica`（1.x 用）と小文字の `space.riinswork.missririca`（2.0 用）の
  Firebase アプリがある（CLAUDE.repo.md）。appId を取り違えない
- 初回の `firebase login`、サービスアカウントの秘密鍵の発行は Console（オーナーの操作）

## プロジェクトへの適用

- エミュレータでの確認を自動化するときは、上の表の adb 操作と `dumpsys notification` を使い、
  スクリーンショットは見た目の確認に絞る
- ローカルの dev インスタンスに繋ぐ手順（hosts・`adb reverse`）は CLAUDE.repo.md が正

## 注意点・制約

- 日本語の入力は adb ではできない。ログインや投稿の検証は ASCII のテストデータで行う
- 署名の違うビルド（デバッグ・配布版・Play 版）は上書きインストールできない（CLAUDE.repo.md）

## 参照

- 出典: wasurenainder の `.claude/addf/knowhow/android-emulator-e2e-from-claude-code.md`・
  `firebase-setup-without-console-clicking.md`
- [webpush-fcm-relay.md](webpush-fcm-relay.md) — エミュレータでの FCM 受信（バックグラウンド時のみ表示）
- [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) — cmdline-tools の SDK ルート

## キーワード

Android, エミュレータ, AVD, adb, avdmanager, hw.keyboard, show_ime_with_hard_keyboard, input text, dumpsys notification, am start, Gboard, google_apis_playstore, firebase-tools, apps:sdkconfig, SHA-1
