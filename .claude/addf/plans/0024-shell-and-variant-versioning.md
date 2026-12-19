# Plan 0024: 版名を「シェルの更新」と「フォーク・バージョン（variant）の更新」の 2 段の番号にし、案内と更新ログを分ける

## 実装状況: 完了（2026-12-19。updater デプロイ済み〔2055ab14〕・シミュレータで確認済み・ストア 2.0.6 で公開し `2.0.6+ota.0.2` を配信）

owner_feedback: 済
feedback_ask: シェルの版の見せ方・使っているフォーク・バージョンが更新されたときの案内・フォーク・バージョンの更新ログの作り方（要オーナー確認 1〜3。2026-12-18 に回答済み）
feedback_since: 2026-12-18

> 出典: 2026-12-18 のオーナーの依頼「MissRirica のバージョン体系の刷新。variant 更新とシェルのバージョンの更新ログを分離したい
> （variant 更新だけの場合、『シェルのバージョンが上がった』と案内しないで済むようにしたい）」。
> 版名の形 `<ストアの版>+ota.<n>.<m>`（シェルの更新で n を上げて m を 0 に、variant の更新で m を上げる。m だけの変化は
> システムメッセージで案内しない）はオーナーの案（同日）。

## 前提の変化（2026-12-18、実装の前に決まったこと）

- 新しい形の版名の最初は、**ストアの版 2.0.6 向け**にする。2.0.6 で iOS と Android の版をそろえる（今は iOS 2.0.5・Android 2.0.4）。
  2.0.6 のストアの更新を「OTA の採番が変わりました」というチェンジログで出し、Plan 0023 以降の修正もそこにまとめる（オーナー方針）
- updater と採番は、古い形の版名（`ota.<日付>.<連番>`）も扱えるままにする（2.0.4・2.0.5 向けに登録済みの release が残るため）
- 同梱のシェルの指紋の記録（`script/store-shell-hashes.json`）は、`npm run sync:store*` から自動で取る
  （package.json のスクリプトが build-shell の `--store` に `--record-store-shell` を付ける）
- 版の表示（Riricaメニュー・システムメッセージ・「アプリを更新しました」）はシェルの版（`2.0.6（更新 3）`）を使う。同梱（OTA でない）ではストアの版だけを見せる

## 関連 Plan

- [Plan 0017: 自前のライブアップデート](done/0017-self-hosted-live-update.md) — 今の版名（`<ストアの版>+ota.<日付>.<連番>`）と配信の仕組みの元
- [Plan 0022: OTA の差分を小さくする](done/0022-ota-delta-and-delivery-redesign.md) — release のメタデータを shell と variant の断片に分けた元
- [Plan 0023: ririca の機能ブランチのまとめ直し](0023-squash-ririca-feature-branches.md) — 全 variant の作り直しを伴う。そのときの OTA が「フォーク・バージョンだけの更新」の典型になる
- [Plan 0025: 案内の頻度の見直し](0025-notice-frequency.md) — 同じ日に決めた「最新の版にだけ OTA を配る」方針の上に立つ。0024 より先に出すなら今の形の版名で出す
- [Plan 0010: variant の作り直しの自動化](0010-variant-telemetry-and-update-tickets.md) — 0024 が前提。毎日の variant だけの OTA で「アプリを更新しました」を出さないため。フォーク・バージョンの更新ログ（項目 5）は自動の作り直しの報告にも使う

## 目的

OTA の版名を `<ストアの版>+ota.<n>.<m>` にする。n はシェル（MissRirica 自身のコード）の更新の番号、m は同じシェルの上での
フォーク・バージョン（variant）の更新の番号。端末は n が変わったときだけ「アプリを更新しました」と案内し、m だけの変化は案内しない。
更新ログもシェルとフォーク・バージョンで分ける。

## 現状の挙動

- 版名は `<ストアの版>+ota.<YYYYMMDD>.<n>`（`script/ota-publish.mjs` の decideVersion。n はストアの版ごと・日ごとの連番）。
  build-shell が ririca-assets.json の `shellVersion` に同じ値を書き、端末・Sentry の release・User-Agent がそれを使う
- 新しい版を適用すると、シェルの中身が変わったかどうかに関係なく「アプリを更新しました（<版名>）」を出す
  （`src/shell/live-update.js` の APPLIED_KEY が版名と違えば出す）。古いシェルも、版名が変われば
  「新しい版を用意しました。再読み込みすると反映されます」を出す（announce。Misskey の画面にいるとき）
- 直近の OTA の多くは variant の作り直し・追加だけ（12-14・12-15・12-17（1）（3））。それでも利用者には「アプリを更新しました」が出る
- CHANGELOG.md はシェルの修正と variant の更新を同じ見出し（`### OTA <版名> / <版名>`）に混ぜて書いている（12-17（2）・12-16（5）・12-10）
- release のメタデータの `shell.part` は、ririca-assets.json・changelog.json・server-list.json を含むので毎回変わる。
  今の情報ではシェルが変わったかを見分けられない

### 変えられない制約

- **バンドルの版名は毎回変える**。端末は版名で「最新か」を判断し、同じ版名なら足りない variant・言語だけを取り直す
  （live-update.js の `result.version === current.version`、ota-state.js の pickAdoptableBundle・片付け・失敗の記録）。
  新しい形でも、variant だけの更新で m が上がるので満たせる
- **版名の先頭は `<ストアの版>` のまま**。Capgo のプラグインは major.minor.patch をネイティブの版と比べ、小さいと拒む（`+` 以降は見ない）
- **Sentry の release は版名のまま**（`missririca@<版名>`）。ソースマップの照合がバンドルの単位なので
- 古い形の版名（`ota.20261217.3`）と新しい形（`ota.3.0`）が同じ updater に並ぶ。古いストアの版（2.0.2・2.0.3 など）向けにはもう OTA を出さないが、すでに登録した古い形の release は残る

## 変更内容（項目）

### 項目 1: 版名の採番（ota-publish）

- **対象**: `script/ota-publish.mjs`（decideVersion・版名の正規表現）、`script/build-shell.mjs`、`script/lib/`（新しい純関数）
- 版名の形: `<ストアの版>+ota.<n>.<m>`（n・m は 0 以上の整数、先頭に 0 を付けない）
  - **n = 0 はストアの同梱と同じシェル**。ストアの版を上げたら n は 0 から数え直す（同梱のシェルに variant だけ足した OTA は `2.0.6+ota.0.1`）
  - シェルが変わったら n を +1 して m を 0 に、シェルが同じで variant だけが変わったら m を +1
  - 同じストアの版に新しい形の release が無いとき（古い形だけの場合を含む）は、指紋が同梱の記録と同じなら n = 0, m = 1、違う・記録が無ければ n = 1, m = 0 から始める
- シェルが変わったかは**配信のスクリプトが自動で判定する**（人が毎回選ぶと取り違えるため）:
  - build-shell が、シェルのコードだけのハッシュ（指紋）を求める。対象は `www/` から `vite/`・ririca-assets.json・changelog.json・
    data/server-list.json・ソースマップを除いたもの（launcher の JS・CSS・index.html・sentry.js・画像など）。並びを固定して sha256 を取る
  - ota-publish は、同じストアの版の直前の release の指紋（`shell.hash`）と比べる。同梱のシェルの指紋は、ストアのビルドのときに
    `script/` 配下の記録（例 `script/store-shell-hashes.json`、ストアの版ごと）に残し、n = 0 の判定に使う
  - `--shell`（n を上げる）/ `--variants-only`（m を上げる）で判定を上書きできる。判定の結果と理由は publish の出力に表示する
- release のメタデータの `shell` に `hash` を足す（次の採番で比べるため）
- 版名の形の正規表現は ota-publish・updater・changelog.js の 3 か所にある。共通の定義（`script/lib/ota-version.mjs` など）に寄せられるものは寄せ、
  updater（TypeScript・別パッケージ）はテストで同じ例を通して揃える

### 項目 2: 更新サーバー

- **対象**: `updater/src/types.ts`・`release.ts`・`index.ts`
- parseVersion・validateRelease が新旧どちらの形も受け付ける
- compareVersions（同じストアの版の中で最新を選ぶ）は、**古い形 < 新しい形**、新しい形どうしは (n, m) の数値順にする。
  そのまま数字で比べると、古い形の n（日付 20261217）が新しい形の n より大きく見えて、新しい版が選ばれなくなる
- Release の `shell` に `hash?` を足し、validateRelease が捨てないようにする（今は決まった項目だけで組み直している）
- `/admin/releases?native=` の応答に、採番に要る情報（直前の release の版名と `shell.hash`）が含まれることを確かめる

### 項目 3: 端末の案内の出し分け

- **対象**: `src/shell/live-update.js`、`src/shell/launcher.js`、`src/shell/ota-progress-view.js`
- 案内の決め方を純関数に切り出してテストする（前に適用した版名と今の版名から決める）:

  | 前に適用した版 | 今の版 | 案内 |
  |---|---|---|
  | 覚えていない・古い形・ストアの版が違う | — | 「アプリを更新しました（<シェルの版>）」＋チェンジログへの「›」 |
  | n が同じ | m だけが変わった | 案内しない（要オーナー確認 2） |
  | n が違う | — | 「アプリを更新しました」 |
  | 同梱（ストアの版） | `ota.0.<m>` | 案内しない（同梱と同じシェル） |

- announce（古いシェルが出す「新しい版を用意しました」）は、`/check` の版の n が今と同じなら、使っているフォーク・バージョンが変わるときだけ出す
  （文言は「<サーバー名> 用のフォークを更新しました。再読み込みすると反映されます」など）。使っていない variant だけが変わった版は、裏で切り替えて何も言わない。
  この出し分けは新しいシェルから効く（今動いている古いシェルは、切り替えの最初の 1 回は今の文言を出す）
- 裏で variant・言語を取って切り替えるとき（launcher.js の「…用のフォークを用意しました」）、版名が新しくなっても n が同じなら「アプリを更新しました」を出さない
- ロールバックの案内（「更新をうまく開けなかったため…」）は今のまま

### 項目 4: 版の見せ方

- **対象**: `src/shell/launcher.js`（Riricaメニューの「アプリの版」・3 本指の診断）、フィードバックのフォーム、`src/shell-sentry/entry.js`
- Riricaメニューの版の表示を 2 段に分ける: アプリの版（シェルの版。見せ方は要オーナー確認 1）と、
  使っているフォーク・バージョン（variant 名と frontend の版）。バンドルの版名は「詳細」に出す（不具合の報告で使うため）
- Sentry のイベントにタグ `shell_rev`（n）を足す。release 名は版名のまま
- User-Agent の `MissRirica/<版名>` は変えない（サーバー側のログで版を追えるようにしておく）

### 項目 5: 更新ログの分離

- **対象**: `CHANGELOG.md`、`src/shell/changelog.js`、`script/build-shell.mjs`、`script/ota-publish.mjs`
- CHANGELOG.md はシェルの変更だけを書く。見出しは n で書く（例 `### アプリ 2.0.5+ota.3`）。
  同じ n を複数のストアの版に配るとき（2.0.4 と 2.0.5 など）は、今と同じく見出しに並べる
- フォーク・バージョンの更新は別の記録にする。作り方は要オーナー確認 3。推奨は自動生成: ota-publish が、直前の release の catalog
  （variant ごとの frontend の版）と今回の差分から「追加・作り直し・削除」を求め、`changelog-variants.json` のような
  データに追記してから build-shell を呼ぶ（同じバンドルに入る）。手で書く必要がなくなる
- Riricaメニューのシステムメッセージのタブ: 「アプリの更新」と「フォーク・バージョンの更新」を切り替えて見られるようにする
- 既存の項目（2026-12-17 まで）は書き換えない。changelog.js は古い見出し（`### OTA <日付の版名>`）も読めるままにする

### 項目 6: 文書

- `CLAUDE.repo.md`（ライブアップデートの「版の付け方」「配信の手順」、CHANGELOG の書き方）、knowhow `capacitor-updater-self-hosted.md`、
  add-frontend-variant スキル（OTA の手順で CHANGELOG を手で書かなくてよくなる）、`docs/design.md`（案内の文言の方針）

## 影響範囲

- シェル（src/shell）・ビルドと配信のスクリプト・updater（デプロイが要る）・CHANGELOG の書き方・Sentry の release 名の形
- **updater のデプロイを先にする**。新しい形の版名を登録する前に、updater が新しい形を受け付け、古い形より新しいと判定できること
- ストア 2.0.4・2.0.5 の端末: 新しい形の最初の OTA（`ota.1.0`。この機能を入れたシェルの更新）では今までどおり「アプリを更新しました」が出る。
  そのあとの m だけの更新から案内が出なくなる
- OTA は各プラットフォームの最新のストアの版にだけ配る（2026-12-18 オーナー方針、CLAUDE.repo.md「OTA を配る相手」）。新しい形の版名を出すのは最新の版向けだけで、古いストアの版の端末は古い形の版名と今の案内のまま残る。updater は古い形の release を今までどおり受け付ける
- 次のストアの版（2.0.6 以降）の同梱のシェルに入れば、同梱の時点から出し分けが効く

## テスト方針

- 純関数のテスト（node:test）:
  - 採番: 直前が無い・古い形だけ → `ota.1.0`、シェルが同じ → m+1、シェルが違う → n+1・m=0、同梱と同じシェル → `ota.0.<m>`、上書きの指定
  - シェルの指紋: 対象外のファイル（ririca-assets.json・changelog.json・vite/）を変えても変わらない、シェルの JS を 1 文字変えると変わる
  - 案内の決め方: 項目 3 の表の各行
  - changelog.js: 新旧の見出し
  - フォーク・バージョンの更新ログの差分: 追加・作り直し・削除
- updater（vitest）: 新旧の形の登録、古い形と新しい形が並んだときに新しい形が最新に選ばれること、`shell.hash` が保たれること
- 手元の確認: `updater` を wrangler dev で動かし、iOS シミュレータで (1) シェルを変えた版 `ota.1.0` → 「アプリを更新しました」、
  (2) variant だけを変えた版 `ota.1.1` → 案内なし（使っているフォーク・バージョンなら要オーナー確認 2 の動き）、を順に配って確かめる
  （CLAUDE.repo.md「手元での確認」の手順）
- 本番: 最初の OTA は beta で出し、TestFlight / App Distribution の端末で確かめてから promote

## 破壊的変更の許容範囲

- 版名の形は変える（オーナーの案）。ただし updater は古い形を受け付け続け、古いシェルは版名の一致しか見ないので動き続ける
- release のメタデータ・`/check` の応答・ririca-assets.json は項目を足すだけにする
- CHANGELOG の見出しは新しい形に変えてよい。既存の項目は書き換えず、古い形も読めるままにする

## 要オーナー確認

回答（2026-12-18 オーナー）: 1 は (a)、2 は (b)、3 は (a)。4 は前に回答済み。

1. **利用者に見せるシェルの版の形** → **(a)**。「2.0.6（更新 3）」。n = 0 のときは「2.0.6」だけ:
   (a) 「2.0.5（更新 3）」（推奨。n だけを見せる。m は詳細の版名でだけ見える）
   (b) 版名のまま（`2.0.5+ota.3.2`）
   (c) 「2.0.5+ota.3」（m を落とした版名）
2. **使っているフォーク・バージョン（variant）だけが更新されたとき（m だけの変化）の案内** → **(b)**。
   実装では、この端末が使っているフォーク・バージョン（台帳のアカウント・30 日以内に使ったもの）が変わったときだけ控えに残し、
   使っていないものだけが変わった版では何も残さない。取得した版の「新しい版を用意しました」（announce）も n が同じなら出さない:
   (a) 何も出さない
   (b) トーストは出さず、システムメッセージの「フォーク・バージョンの更新」の控えにだけ残す（推奨。気づかせないが、あとから追える）
   (c) 短いトースト「misskey.io 用のフォークを更新しました」を出す
3. **フォーク・バージョンの更新ログの作り方** → **(a)**: (a) ota-publish が差分から自動で作る（推奨） (b) CHANGELOG.md に手で別の見出しを書く
4. ~~`ota/2.0.2-2.0.3` に入れるか~~ → **入れない**（2026-12-18 オーナー回答「ストア更新で新しいのを publish したら最新版のみに OTA を配る」。2.0.2・2.0.3 向けの OTA 自体を止める）

## 実装の記録（2026-12-18）

- 版名の読み方・並び・見せ方・案内の決め方: `src/shell/ota-version.js`（シェルと配信のスクリプトで共有。updater は同じ例をテストで通す）
- 採番: `script/lib/ota-numbering.mjs`。シェルの指紋: `script/lib/shell-hash.mjs`（`www/` から `vite/`・`client-assets/`・`twemoji/`・`fluent-emoji/`・
  ririca-assets.json・changelog.json・changelog-variants.json・data/server-list.json・ota-builtin-hashes.json・`*.map` を除き、
  テキストの `?v=<8 桁>` を外してから、パスと中身の sha256 を並べて sha256）。同梱の指紋の記録は `script/store-shell-hashes.json`
  （`{ "<ストアの版>": { "ios": { hash, commit, dirty?, recordedAt }, "android": … } }`。両方が同じときだけ n = 0 の判定に使う）
- フォーク・バージョンの更新ログ: `script/lib/variant-changelog.mjs`（差分・記録）と `src/shell/variant-changelog.js`（画面の文・範囲の抽出）。
  記録は `script/variant-changelog.json`（ota-publish が登録に成功したあとに書く。コミットする）、配るのは `www/changelog-variants.json`
- ota-publish: 仮の版名で組んでから指紋を求め、`/admin/releases?native=` の一覧（`shellHash`・`variantInfo` を足した）と比べて版名を決め、
  ririca-assets.json の shellVersion と changelog-variants.json を書き直す。`--shell` / `--variants-only` / `--version`。release の `shell.hash`
- updater: 新旧の版名の読み取りと並び（古い形 < 新しい形、(n, m) の数値順）、`shell.hash` を保つ、一覧に `shellHash`・`variantInfo`
- シェル: 起動時の案内（live-update.js の noticeApplied）、announce の抑止、Riricaメニューの版の表示（`2.0.6（更新 3）`＋詳細の版名）、
  システムメッセージのタブの「アプリの更新」「フォーク・バージョン」、動作バージョンの「自動」に今の frontend の版、3 本指の診断、Sentry タグ `shell_rev`
- CHANGELOG.md の見出しは `### アプリ 2.0.6+ota.<n>`（同じ n を複数のストアの版に配るときは ` / 2.0.5+ota.<n>` と並べる）。
  n = 0（同梱と同じシェル）の OTA はシェルの変更が無いので CHANGELOG.md に書かない

## 完了条件

- [x] `npm test`・`npm run lint`・`cd updater && npm test && npm run typecheck` が通る
- [x] 古い形の release が並ぶ updater に新しい形の版を登録すると、`/check` が新しい形の版を返す（updater の vitest。本番は未デプロイ）
- [ ] variant だけを変えた版を配ると m だけが上がり、使っていないフォーク・バージョンなら何も出ず、使っているフォーク・バージョンなら要オーナー確認 2 の動きになる（シミュレータで確認）
- [ ] シェルを変えた版を配ると n が上がって m が 0 になり、「アプリを更新しました」とシェルの版が出て、「›」でアプリの更新ログの項目へ移る
- [x] 古い形の release が残った updater で、古いストアの版の端末が今までどおり `/check` で古い形の版を受け取れる（updater の vitest）
- [ ] Sentry のイベントにタグ `shell_rev` が付き、ソースマップが新しい形の release 名で当たる
- [x] CLAUDE.repo.md・knowhow・スキルの手順が新しい体系になっている
- [ ] 案内の文言がオーナーの確認を経ている <!-- human-judgment -->

## AI 実装時間見積もり

1〜2 セッション（スクリプト・updater・シェルの実装とテストで 1、シミュレータでの確認と updater のデプロイ・本番の beta 配信で 1）。
