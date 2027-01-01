---
name: store-release
description: MissRirica 2.0.x の新しいストアの版（App Store・Google Play）を出す手順。最初にストアの更新が必要な変更（ネイティブ・プラグインの手当て・シェルの新機能・同梱の見直し）が計画や日記に残っていないかを洗い出してオーナーに確かめ、版の更新・sync:store・その版向けの OTA の先出し・TestFlight / AAB・hold・審査の提出・取り下げと出し直し・公開・config --store までを正しい順に進める。「ストアに出そう」「2.0.x をリリースしたい」「審査に出して」「公開しよ」と言われたとき、ストアの版を出す前に残りが無いか確かめたいときに使う。提出・公開はオーナーの指示があるときだけ行う。
---

# ストアの版を出す（2.0.x）

このスキルには、ストアの版を出すときの**順序と判断**を書きます。各コマンドの詳しい説明は CLAUDE.repo.md の節
（「テスト（ビルド・Lint）」の sync:store、「TestFlight 配布（fastlane）」、「Android の署名とテスト配布」）、live-update スキルと、
App Store Connect の操作は `/asc`（`.claude/skills/asc/SKILL.md`）を正とします。ここでは重ねて書きません。

2.0.4〜2.0.6 の実際の流れは日誌 `.claude/addf/journal/2026-12-01.md`（12-10）と `2026-12-11.md`（12-16、12-18〜12-19）にあります。

## 決まり（必ず守る）

- **オーナーに必ず確認するのは次の 3 点（と法的申告・例外変更）に絞る**（2027-01-01 オーナー方針）:
  1. **段 0 の収録スコープ**（今回のストアの版に何を入れるか）
  2. **審査の提出・取り下げ**（`asc review submit`・`asc review submissions-cancel`・Play の「審査に送信」）
  3. **承認後の公開**（`asc versions release`・Play の公開。「審査提出まで進めて良い」は公開の許可ではない）
  （加えて、評価のリセット、プライバシー・データ セーフティ申告の変更、新規テスターの追加はオーナーに確認する）
- 上の **段 0 の合意（リリース開始の指示）が出たら、提出直前の状態まで一気通貫で進めてよい**:
  版の更新 → `sync:store` → 未公開の新ネイティブ版向け初回 OTA（`<新しい版>+ota.0.1`）→ TestFlight（既存内部グループ紐付け込み）と FAD（既存テスター）→ `config --hold` → App Store Connect / Play Console の下準備と `asc validate`（blocking 0）まで段ごとに止めずに進める
- 承認後に**公開の指示が出たら、`unhold` → 公開 → ストア反映確認 → `config --store` → 審査中に遅れた variant 差分の追従（`--variants-only`）まで一気に完走する**
- 配信のスクリプト（`script/ota-publish.mjs`）を同時に 2 つ動かさない。毎日 13:00 に variant-watch が OTA を配るので、
  配信の前に `node script/variant-watch/run.mjs status` で鍵と段を確かめ、長く作業するときは `lock acquire --owner store-release` で鍵を取る（終わったら `lock release`）
- 長いコマンド（sync:store・fastlane・gradle）を `| tail` で起動しない。終了コードが隠れる（Feedback.md）。成否は成果物（ipa・aab・apk の mtime、ログの最後の行）で判断する
- パスワード（審査用アカウント・署名鍵）とテスターのメールアドレスをチャット・ファイル・コマンドに書かない。審査メモのパスワードはオーナーに入力してもらう
- FAD は既存のテスターにだけ配る。新しいテスターを足すときはオーナーの了承を得る
- 分割片（aab の分割）など大きな一時ファイルは scratchpad に置く。削除がクラシファイアに止められたら、回避せずオーナーに頼む

## 段 0: ストアの更新が必要な変更が残っていないか確かめる

ストアの版は数日おきにしか出せず、審査も挟みます。OTA で配れない変更（ネイティブ・プラグイン・シェルの新機能）を取りこぼすと、次のストアの版まで届きません。
版を上げる前に、未配信・未着手のものを洗い出してオーナーに確かめます。

### 0-1. 基準のコミットを決める

直前のストアの版を組んだコミットは `script/store-shell-hashes.json` に記録されています（sync:store が書く）。

```bash
cd /Users/riin/workspace/missRirica-client
BASE=$(node -e 'const r=require("./script/store-shell-hashes.json");const v=Object.keys(r).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).at(-1);console.log(r[v].ios?.commit??r[v].android?.commit)')
echo "$BASE"; git log -1 --format='%h %ad %s' --date=short "$BASE"
```

### 0-2. コミット済みで未配信のネイティブの変更

```bash
NATIVE=(ios/App/App ios/App/ShareExtension ios/App/NotificationService ios/App/App.xcodeproj
  android/app/src/main android/app/build.gradle android/app/proguard-rules.pro android/build.gradle android/variables.gradle
  capacitor.config.json patches package.json package-lock.json)
git log --oneline "$BASE"..HEAD -- $NATIVE
git diff --stat "$BASE"..HEAD -- $NATIVE
```

（Bash ツールは zsh なので配列はこの形で渡せる。）出てきたものは、今回のストアの版に自動で入る。実機・エミュレータで確かめ終えているかを見る。
`package.json` の差分は `dependencies` の `@capacitor/*`・`@capgo/*`・`@sentry/capacitor` などネイティブを持つものだけが対象になる。

### 0-3. 2.0 に入っていないブランチ・worktree

```bash
git branch --no-merged 2.0
git worktree list
```

`feat/*`・`release/*` に、ストア経由で出すと決めたシェルの新機能やネイティブの変更が残っていないかを見る（2.0.4 では `feat/share-timeline` をこの形で待たせていた）。
`ota/*` は古い版向けの OTA 用で、ストアの版には関係しない。

### 0-4. 計画・日記・文書に残っているもの

```bash
PAT='次のストア|ストア経由|ストアで直す|ストアの版で|ストアのリリースで|同梱のシェル|ネイティブ 2\.0|ネイティブの変更|patch-package|Info\.plist|AndroidManifest|NSE|ShareExtension|権限|プライバシー|刈り込|2\.0\.[0-9]+ で'
grep -nE "$PAT" TODO.md .claude/addf/plans/*.md docs/upstream/*.md
```

- `.claude/addf/plans/*.md` は done/ を含まない（このグロブで done/ は拾わない）。Plan は `## 実装状況:` と「影響範囲」「要オーナー確認」の欄も読む。
  「ネイティブの変更なのでストアの版で配る」と書かれた未着手・作りかけの Plan が候補になる
- `docs/upstream/*.md` は 2 つの欄を見る。冒頭の「手元の手当て」（patches/ の中身。Capgo に取り込まれたらプラグインを上げて手当てを外す＝ネイティブの変更）と、
  「未確認（ネイティブ X で確かめる）」のような次のビルドで確かめる約束
- 日誌（`.claude/addf/journal/`）と Progress.md は、直前のストアの版を出した日（0-1 の `recordedAt`）以降の日記の「次の自分へ」と「気になっていること」を読む。

```bash
# 直前のストアの版の日（YYYY-MM-DD）以降の日記を、日誌と Progress.md から拾う。日誌は 10 日ごとのファイルなので、その日を含むファイルから後ろを読む
SINCE=2026-12-18   # 直前のストアの版の日に置き換える
for f in .claude/addf/journal/*.md .claude/addf/Progress.md; do
  awk -v s="##### $SINCE" 'index($0,"##### ")==1 && $0>=s {on=1} on' "$f"
done | grep -nE '次の自分へ|気になっていること' | grep -E "$PAT|ストア|ネイティブ|同梱"
```

grep に当たったものは候補にすぎない。前後を読み、もう済んでいるもの（例: 2.0.4 で入れた share-timeline）を外す。

### 0-5. ほかに見るもの

- **同梱の見直し**: `script/bundled-variants.json` の `default` と同梱の 3 本。同梱の 3 本は sync:store のときの `frontends/` の中身がそのまま入る
- **既定の variant を上げる時機**（2026-12-20 オーナーの決定）: 既定（`default`）を本家の新しい版に上げてよいのは次のときだけ。
  - その月の最初のリリース（例 2026.12.0）は、本家の公開から 14 日たってから。公開日は `gh release view <タグ> -R misskey-dev/misskey --json publishedAt` で確かめる
  - その月の 2 回目以降のリリース（例 2026.12.1）は、いつ上げてもよい
  - 切り替えるのは**ストアの更新のときだけ**（この段 0 で判断し、段 1 の版の更新と同じコミットで `default` を書き換える）。既定を上げるためだけにストアの版は出さない
  - 14 日の判断は、そのストアの版を組む（sync:store）日で行う
  - 既定は OTA の catalog の `default` にも入る（`build-shell.mjs` が `ririca-assets.json` に書き、`ota-publish.mjs` がそれを catalog に載せる）。
    書き換えたコミットから出した OTA は、古いストアの版の端末でも既定を切り替える。審査の間に古いストアの版へ OTA を出すときはこの点をオーナーに確かめる
  - 例: 2026.12.0 は 2026-12-12（UTC）に公開されたので、2026-12-26 以降に組むストアの版（2.0.7 の見込み）で上げられる
- **CHANGELOG.md**: 直前のストアの節より後の `### アプリ <版>+ota.<n>` は OTA で配り済み。ストアの節に重ねて書く必要はない
- **ストアの申告に響く変更**: 収集するデータ・権限・外部への送信が変わるなら、PrivacyInfo.xcprivacy、App のプライバシー（ASC の Web。オーナー操作）、
  Play のデータ セーフティ、プライバシーポリシー（同梱と riinswork.space）も直す（2.0.3 のフィードバックのフォームで漏れかけた）
- **プラグインの更新**: `npm outdated @capacitor/core @capacitor/ios @capacitor/android @capgo/capacitor-updater @sentry/capacitor`。上げるとネイティブが変わり、patches/ の当て直しが要る
- **Sentry**: 直し先がネイティブの未解決の issue（TCC での強制終了、ネイティブのクラッシュ）。`asc testflight crashes list` も見る

### 0-6. オーナーに確かめる

洗い出した結果を表にしてオーナーに出し、今回のストアの版に入れるかを決めてもらいます。

| 項目 | 種類 | 出典 | 案 |
|---|---|---|---|
| （例）Android の差分のキャッシュ（capgo_downloads）を刈り込む | ネイティブ（patches/） | Plan 0026・日記 2026-12-19 | 入れる |

種類は「ネイティブ」「シェルの新機能」「同梱の見直し」「次のビルドで確かめる」「ストアの申告」のどれかにする。
入れると決まったものを先に実装・確認し、それが済むまでは段 1 に進まない。見送ったものは TODO.md か Plan に「次のストアの版の候補」と書き残す。
何も無かったときも「洗い出した結果、無し」と報告する。


## 段 1: 版を決めて書き換える

- 版は 2.0.x の x を 1 つ上げる。書き換えるのは `package.json` の `version`、`ios/App/App.xcodeproj/project.pbxproj` の `MARKETING_VERSION`（6 か所。本体・共有シート・通知サービスの Debug/Release）、
  `android/app/build.gradle` の `versionName` と `versionCode`、`capacitor.config.json` の `appendUserAgent`（`MissRirica/<新しい版>`）。`grep -c "MARKETING_VERSION = <新しい版>;" ios/App/App.xcodeproj/project.pbxproj` が 6 になることを確かめる
- `versionCode` は Play にアップロードするたびに 1 つ上げる（同じ版の出し直しでも上げる。2.0.6 は 20008 → 20009）。iOS のビルド番号は fastlane が採番するので手で上げない
- iOS と Android の版はそろえる。片方だけ出すときも `package.json` は 1 つなので、版をそろえたまま出さない側は次のストアの版に回す（2.0.5 は iOS だけ出し、Android は 2.0.4 のままだった）
- **版を上げたあと、2.0 にストア経由のシェルの変更を入れると、variant-watch は今のストアの版向けの OTA を「配信待ち」にして配らなくなる**（版名が `+ota.<n>.0` になるため）。
  審査が長引きそうなら、ストア経由の変更を release ブランチに分けるかをオーナーと決める（2.0.4 は `release/2.0.4` の worktree で作った）
- CHANGELOG.md に `### ストア <新しい版>（審査中）` の節を足す（利用者に見せる言葉で、OTA で配り済みのものは「アプリ内の更新で届けてきた改善も含みます」とまとめる）
- `store/listing/` に `ja-new-<版>.txt`・`en-new-<版>.txt`（App Store の新機能）と `play-release-notes-<版>.txt`（Play のリリースノート。`<ja-JP>`・`<en-US>` の言語ごとに **500 文字まで**）を作る。
  説明文（`ja-desc.txt`・`en-desc.txt`）も機能の追加に合わせて見直す。Play の掲載情報の保存済みの変更は、次の「審査に送信」で一緒に出る
- 品質ゲート Stage 1（CLAUDE.repo.md「テスト（ビルド・Lint）」の末尾。lint・テスト・build:shell・iOS と Android のビルド）を通してからコミットする

## 段 2: sync:store と、その版向けの OTA を審査の前に出す

同梱は 3 本だけなので、新しいストアの版向けの OTA が /check で返らないと、同梱に無い variant の利用者は近い版で開くことになります（live-update スキル「同梱を絞る」）。
そのため OTA を審査の前に production に出します。

1. シェルの変更をすべてコミットした作業ツリーで `npm run sync:store` を実行する（記録に `dirty` が付くと OTA の採番がその記録を使わない）。
   `script/store-shell-hashes.json` の新しい版の記録をコミットする。`ios/App/App/` が検証用の状態（テスト鍵・`httpsOnly: false`）でも、sync:store で作り直される
2. `node script/ota-publish.mjs publish --remote --native <新しい版> --dry-run` で版名を確かめる。ストアの同梱と同じシェルなので `<新しい版>+ota.0.1` になるはず。
   `ota.1.0` になったら、sync:store のあとにシェルが変わったか、記録をコミットし忘れている
3. `node script/ota-publish.mjs publish --remote --native <新しい版> --promote --sentry` で未公開の新ネイティブ版向け初回 OTA を出す（既存ユーザーには届かないため、リリース開始の指示があれば確認不要）。`script/variant-changelog.json` の更新をコミットする
4. `curl -s 'https://ririca.riinswork.space/check?platform=ios&native=<新しい版>&build=1'` で新しい版が返ることを確かめる

## 段 3: ビルドとテスト配布

1. iOS: `cd ios/App && bundle exec fastlane ios beta`（中で `sync:store:ios` が動き、指紋を記録し直す。同じ指紋なら store-shell-hashes.json の差分は `recordedAt` だけになる。
   指紋が変わっていたら止まって原因を見る）。採番されたビルド番号を控える。`asc builds wait --app 1659214999 --latest` で処理の完了を待ち、テスターグループへの紐付けを `/asc` の手順で確かめる
2. Android: `npm run sync:store:android` → `cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew bundleRelease assembleRelease`。
   `sync:store:ios` だけでは Android の assets は更新されない。`npm run sync` だと全 variant が入る
3. FAD に APK を既存のテスターへ配る（CLAUDE.repo.md「Android の署名とテスト配布」）
4. R8（リリース版）の動作は、エミュレータか FAD の端末で起動・ログイン・OTA の取得まで確かめる（2.0.4 では R8 の keep 漏れで notifyAppReady の印が効いていなかった）
5. store-shell-hashes.json・variant-changelog.json の記録をコミットして push する

## 段 4: hold を入れて審査に出す

1. 審査に出す前に hold を入れる。**1 回に 1 プラットフォームずつ**（並べると後ろが落ちる）:
   `node script/ota-publish.mjs config --remote --hold ios:<ビルド番号>`、続けて `--hold android:<versionCode>`。
   /check で hold のビルドに版が返らないことを確かめる。審査の端末は同梱の 3 本だけで動く（審査用アカウントは mistems）
2. App Store（`/asc` の書き込みの扱いに従う）:
   - `asc versions create --app 1659214999 --version <新しい版> --platform IOS`（前の版から文面をコピー）。リリースの種類は「手動でリリース」
   - 新機能（whatsNew）を `store/listing/ja-new-<版>.txt`・`en-new-<版>.txt` で差し替える
   - 評価のリセットが要るかはオーナーに確かめる（asc ではできず、ASC の Web で選ぶ）
   - `asc versions attach-build` → `asc validate --app 1659214999 --version <新しい版>`（blocking 0）→ オーナーの指示で `asc review submit`
3. Google Play（Chrome で Play Console を操作する）:
   - 「管理対象の公開」がオンであることを確かめる（オフだと承認と同時に公開される）
   - 製品版のリリースを作り、AAB を knowhow `play-console-large-aab-upload.md` の手順（10MB ずつ分割してページ内で結合、SHA-256 の一致を確かめる）で上げる。
     リリース名が「<versionCode> (<versionName>)」になるのを待ち、リリースノートを貼る。公開の割合は完全公開
   - データ セーフティなど申告の変更があれば同じ送信に含める
   - オーナーの指示で「公開の概要」から審査に送信する（クイック チェックのあと自動で審査に回る）
4. CHANGELOG・日記に、提出したビルド番号・submission の id・versionCode を残す

## 取り下げ・出し直しのとき

審査中に入れたい変更が見つかったときの手順です（2.0.6 は 2026-12-18 に取り下げ、12-19 にビルド 32・20009 で出し直した）。

- App Store: オーナーの指示で `asc review submissions-cancel` で取り下げる。版は DEVELOPER_REJECTED で残り、そのまま新しいビルドを紐付け直して出せる
- Google Play: 審査中のリリースはそのまま残し、新しい versionCode の製品版を作り直して送信すると置き換わる。
  **前のリリースが承認済みになって「変更の公開準備完了」に残ることがある**。公開の概要で公開を押すと前のリリースが出るので、公開の前に中身（versionCode）を確かめる
- **既に出した OTA が古いシェルになる**: 段 2 の OTA（`<版>+ota.0.1`）は前のシェルで組んである。新しいビルドにそのまま配ると、新しい同梱のシェルが古いシェルで上書きされる。
  出し直しのビルドを sync:store で組み直して記録をコミットしたあと、`publish --remote --native <版> --variants-only --promote --sentry` で出し直す
  （直前の release と指紋が違うので、指定しないと `ota.1.0` と数えられる。`--variants-only` で n = 0 のまま m を上げ、`<版>+ota.0.2` にする）。
  `--dry-run` で版名を確かめてから出す
- hold は新しいビルド番号・versionCode にも入れる（古いほうも残してよい）

## 承認後: 公開

1. 承認の通知を受けたら、オーナーの指示を待つ（手動リリースなので承認だけでは公開されない）
2. 公開の直前に hold を外す（1 回に 1 つ）: `config --remote --unhold ios:<ビルド番号>`、`--unhold android:<versionCode>`。/check で新しい版が返ることを確かめる
3. App Store は `asc versions release`、Play は「公開の概要」で公開する（中身の versionCode を確かめてから）
4. 両方のストアのページが新しい版になってから `config --remote --store ios:<新しい版>`・`--store android:<新しい版>` を設定する
   （`curl -s 'https://itunes.apple.com/lookup?id=1659214999&country=jp'` の `version`、`us` も見る。Play はストアのページで見る）。
   段階的公開の途中や、承認だけで配信前のときは設定しない
5. 設定すると、古い版の端末に「ストアに新しい版があります」が出る。variant-watch も次の実行から新しい版に配る（`storeVersions` を見る）
6. 審査の間に variant-watch が古い版にだけ variant の更新を配っていたら、新しい版は取り残される。
   `publish --remote --native <新しい版> --dry-run` でフォーク・バージョンの差分が出るなら、`--variants-only --promote --sentry` で 1 回出して追いつかせる
7. 古い版への方針: OTA は各プラットフォームの最新のストアの版にだけ配る（live-update スキル「OTA を配る相手」）。古い版への最後の OTA（2.0.6 のときの Plan 0025 のようなもの）は、
   オーナーが決めたときだけ出す。live-update スキルの「OTA を配る相手」の版、CHANGELOG のストアの節の「（審査中）」、TODO.md を新しい版に書き換え、日記を書く

## 参照

- CLAUDE.repo.md — 「テスト（ビルド・Lint）」（sync:store）、「TestFlight 配布（fastlane）」、「Android の署名とテスト配布」。OTA は live-update スキル
- `.claude/skills/asc/SKILL.md` — App Store Connect の読み書き
- knowhow `play-console-large-aab-upload.md` — Play Console への AAB の上げ方
- knowhow `capacitor-updater-self-hosted.md` — OTA の版名・キャッシュ・ストアの更新でプラグインがすること
- `.claude/skills/variant-watch/SKILL.md` — 毎日の OTA と鍵
