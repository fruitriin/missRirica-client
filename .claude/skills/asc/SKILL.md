---
name: asc
description: App Store Connect CLI（asc）で MissRirica の App Store Connect を読む・整える。TestFlight ビルドの処理状況とテスターグループへの紐付けの確認、TestFlight のクラッシュとフィードバックの取得、App Store 審査に出す前の準備状況の確認（validate / review doctor / status）、バージョン・メタデータ・スクリーンショットの準備に使う。「TestFlight に出たか確かめて」「審査に出せる状態か見て」「クラッシュを見て」などで使う。審査への提出そのものはオーナーの指示があるときだけ行う。
---

# asc（App Store Connect CLI）

[asc](https://asccli.sh/)（Rork 製、`/opt/homebrew/bin/asc`）で App Store Connect の状態を読み、
提出の準備をする。fastlane（ios/App/fastlane）はビルドとアップロードの正で、asc はその前後の確認と
ストア掲載・審査まわりを受け持つ。

## MissRirica の値

| 項目 | 値 |
|---|---|
| app ID | `1659214999`（`--app` には bundle id も渡せる） |
| bundle id | `space.riinswork.missririca`（本体） |
| 拡張 | `space.riinswork.missririca.share`（共有シート）/ `space.riinswork.missririca.nse`（通知サービス） |
| App Group | `group.space.riinswork.missririca` |
| Team ID | `4Z474DZ677` |
| 2.0 の版 | `package.json` の `version` / Xcode `MARKETING_VERSION`（ビルド番号は fastlane が採番する） |

## 認証

- macOS Keychain の**既定のプロフィール**に、fastlane/.env と同じ App Store Connect API キー
  （App Manager ロール）が登録済み。`--profile` を付けずに叩けば既定が使われる
- 確認: `asc auth status`（ローカルのみ）/ `asc auth status --validate`（API に問い合わせて確かめる）/
  `asc auth doctor`（設定の不整合の診断）
- 新しく登録するときは `asc auth login --name <名前> --key-id ... --issuer-id ... --private-key <.p8 のパス>`
  （登録は `--name`、使うときは `--profile <名前>`。名前が違うので混同しない）。キーの値や .p8 の中身は
  チャット・ファイルに書かない。登録はオーナーに頼んでよい
- **`asc web ...` は Apple ID の Web セッション（2 要素認証）を使う別系統**。App Group の登録・割り当て
  （`asc web app-groups`）や App のプライバシー（`asc web privacy`）はこちらでしかできない。
  `asc web auth login` はオーナー本人の操作なので Claude は実行しない。`asc web auth status` で
  セッションの有無だけ確かめ、無ければオーナーに頼むか Chrome での操作に切り替える

## 書き込みの扱い（必ず守る）

- 読むだけのコマンド（`list` / `view` / `info` / `status` / `validate` / `doctor` / `--help` / `--dry-run`）は自由に使ってよい
- **TestFlight の既存内部テスターグループへのビルド紐付け**（`asc builds add-groups`）は、TestFlight アップロード後の定型作業として確認を待たずに実行してよい（新規テスターの追加は引き続きオーナーの了承を得る）
- **ストア審査の下準備（ステージング）**（`versions create`・`whatsNew` や文面の更新・`attach-build`・`screenshots upload`・`release stage`）は、オーナーからストアリリースの開始指示が出ているあいだは、提出直前（`asc validate` blocking 0）まで段ごとの了承を待たずに進めてよい（2027-01-01 オーナー方針）。リリース作業の外で個別に App Store Connect を書き換えるときだけ、実行前に何を変えるかオーナーに伝える
- **審査への提出**（`asc review submit` / `asc review submissions-submit` / `asc publish appstore --submit`）、**取り下げ**（`asc review submissions-cancel`）、**公開**（`asc versions release`）は、オーナーがその場で指示したときだけ行う
- 別のエージェントが同じアプリの提出準備をしていることがある。書き込む前に、担当が重なっていないか確かめる

## よく使うコマンド

### 全体を一度に見る

```bash
asc status --app 1659214999 --output table          # ビルド・TestFlight・審査・提出の一覧
asc status --app 1659214999 --include builds,testflight
asc status --app 1659214999 --until processed --timeout 30m   # 最新ビルドの処理完了まで待つ
```

`summary.nextCommands` に次に打つべきコマンドと、それが書き込みかどうかが出る。

### TestFlight ビルド

```bash
asc builds list --app 1659214999 --output table
asc builds info --app 1659214999 --latest
asc builds wait --app 1659214999 --latest           # 処理（processing）完了を待つ
```

**アップロード後はテスターグループへの紐付けを確かめる**（wasurenainder で 2 回踏んだ）。
fastlane の「Successfully distributed build to Internal testers」は API 呼び出しが通ったという意味でしかなく、
グループに紐付いたことを保証しない。MissRirica の Fastfile の `upload_to_testflight` は `groups:` を
指定していないので、実機の TestFlight アプリに新ビルドが出ないときはまずここを見る。

```bash
asc testflight groups list --app 1659214999 --internal --output table   # グループの一覧と ID
asc testflight groups list --build-id <BUILD_ID>                         # そのビルドが入っているグループ
# 紐付いていなければ既存の内部グループへ紐付ける（定型作業。確認不要）:
asc builds add-groups --app 1659214999 --latest --group "<グループ名か ID>"
```

内部グループに「すべてのビルドに自動でアクセス」が付いていれば明示の紐付けは要らない
（`groups list --build-id` はその種のグループも拾う）。

### クラッシュとフィードバック（実機の不具合調査）

```bash
asc testflight crashes list --app 1659214999 --sort -createdDate --limit 10
asc testflight crashes log --submission-id <SUBMISSION_ID>     # クラッシュログ本文
asc testflight feedback list --app 1659214999
```

JS 側のエラーは Sentry（sentry-check スキル）、ネイティブのクラッシュはこちらと Xcode Organizer で見る。

### App Store 審査の準備

`<版>` は対象のストアの版（`package.json` の `version`）に置き換える。

```bash
asc versions list --app 1659214999 --platform IOS --output table
asc validate --app 1659214999 --version <版>                 # 提出できるかの総点検。直す順番つき
asc validate --app 1659214999 --version <版> --ipa <ipa のパス>   # iPad 用スクリーンショットの要否も判定
asc review doctor --app 1659214999 --version <版>            # 審査に出せない理由の説明
asc review status --app 1659214999
```

- `validate` は文字数・必須項目・審査用の連絡先とメモ・カテゴリ・ビルドの添付と処理・暗号化申告・
  価格と配信地域・スクリーンショット・年齢制限を見る。`--deep` は**既にある** Web セッションを使って
  App のプライバシーの公開状態や契約も見る（ログインは始めない）
- MissRirica は iPad でも動くので、iPhone（6.9 インチ）に加えて iPad 13 インチのスクリーンショットが要る
  （素材は `store/screenshots/`）。`asc screenshots sizes` で受け付けるサイズを確かめられる
- 暗号化申告: Info.plist の `ITSAppUsesNonExemptEncryption = NO` があるので、ビルドごとの申告は要らない
- 審査用アカウント（misskey.systems の `tester_ririca`）のパスワードは審査メモに書くが、
  コマンドに直接書かない。オーナーに App Store Connect 上で入力してもらうか、`@env:NAME` で渡す
  （asc の値を取るフラグは `@env:NAME` / `@file:PATH` を受け付ける）

書き込み側（リリース開始指示の下では提出直前まで進めてよい）:

```bash
asc versions create --app 1659214999 --version <版> --platform IOS
asc versions attach-build --app 1659214999 --version <版> --build-number <番号>
asc metadata pull --app 1659214999 --version <版> --dir <dir>   # 読むだけ。ここで今の文面を手元に取れる
asc metadata plan / approve / apply ...                          # 文面の更新（plan で差分を見せてから）
asc screenshots upload --app 1659214999 --version <版> --path <dir> --device-type <型>
asc age-rating view --app 1659214999                             # 読むだけ。edit は書き込み
asc release stage --app 1659214999 --version <版> --build-id <ID> --metadata-dir <dir> --dry-run
```

`release stage` は「版の作成 → 文面 → ビルド添付 → 点検」までを行い、審査には出さない。
足りないもの（年齢制限・スクリーンショット・審査メモ・カテゴリ・価格）があると exit 1 で止まり、
直してから同じコマンドを流すと続きから進む。

## 調べ方

- asc は更新が速く、サブコマンドの形が変わる（wasurenainder のスキルを書いた 2026-07 と 12 月の 5.17 で
  かなり違う）。**使う前に `asc <コマンド> --help` で確かめる**
- やりたいことからコマンドを探す: `asc search "attach build to version" --output json`
- 手順のまとめ: `asc docs show workflows`、API の癖: `asc docs show api-notes`
- zsh の Bash ツールで `asc $cmd --help` のように空白入りの変数を渡すと単語に分かれず
  「unknown command」になる。`asc "$@"` か配列で渡す（`.claude/addf/knowhow/macos-shell-pitfalls.md`）

## asc でできないこと・注意

- API キー（.p8）の発行と、APNs キーの発行・環境の設定は Web UI だけ（Developer Portal の Keys）
- **App Group は public API に無い**。`asc bundle-ids capabilities add --capability APP_GROUPS` は
  App ID に capability を付けるだけで、グループそのものの登録と割り当ては `asc web app-groups`
  （Web セッション）か Developer Portal で行う。MissRirica は 2026-12-02 に Chrome で登録済み
- capability を足したあとは既存のプロファイルが失効する。MissRirica のレーンは sigh で取り直すので、
  次の `fastlane ios beta` で自動的に作り直される
- 「A required agreement is missing or has expired」が出たら Apple の契約の同意待ち。同意はアカウントの
  持ち主（オーナー）しかできない。同意後も API の反映はエンドポイントごとにずれ、wasurenainder では
  `asc builds list` が通ってから fastlane が通るまで約 10 分かかった

## 参照

- 出典: wasurenainder の `.claude/skills/asc-skill/SKILL.md`・`references/capabilities.md`・
  `references/asc-api-key.md`・`scripts/testflight-verify-groups.sh`・`scripts/testflight-crashes.sh`、
  knowhow `testflight-first-upload-checklist.md`（MissRirica 向けに書き直し、asc 5.17.0 の `--help` で
  コマンドを確かめた）
- `.claude/addf/knowhow/fastlane-testflight-ios-distribution.md` — fastlane 側の知見
- CLAUDE.repo.md「TestFlight 配布（fastlane）」
