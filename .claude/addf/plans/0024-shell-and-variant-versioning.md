# Plan 0024: 版の体系を刷新し、シェルの更新と画面（variant）の更新を分けて案内する

## 実装状況: 未着手

owner_feedback: 待ち
feedback_ask: シェルの版の見せ方・使っている画面が更新されたときの案内・画面の更新ログの作り方（要オーナー確認 1〜3）
feedback_since: 2026-12-18

> 出典: 2026-12-18 のオーナーの依頼「MissRirica のバージョン体系の刷新。variant 更新とシェルのバージョンの更新ログを分離したい
> （variant 更新だけの場合、『シェルのバージョンが上がった』と案内しないで済むようにしたい）」。

## 関連 Plan

- [Plan 0017: 自前のライブアップデート](done/0017-self-hosted-live-update.md) — 今の版名（`<ストアの版>+ota.<日付>.<連番>`）と配信の仕組みの元
- [Plan 0022: OTA の差分を小さくする](done/0022-ota-delta-and-delivery-redesign.md) — release のメタデータを shell と variant の断片に分けた元
- [Plan 0023: ririca の機能ブランチのまとめ直し](0023-squash-ririca-feature-branches.md) — 全 variant の作り直しを伴う。そのときの OTA が「画面だけの更新」の典型になる
- [Plan 0010: 同梱の更新チケット](0010-variant-telemetry-and-update-tickets.md) — variant の更新を追う仕組み。画面の更新ログ（項目 5）と情報源を共有できる

## 目的

OTA の版を「バンドルの版名」「シェル（MissRirica 自身のコード）の版」「画面（variant）の版」の 3 つに分けて扱い、
シェルが変わったときだけ「アプリを更新しました」と案内する。画面だけの更新は、シェルの更新ログと別に記録する。

## 現状の挙動

- 版名は 1 種類だけ: `<ストアの版>+ota.<YYYYMMDD>.<n>`（`script/ota-publish.mjs` の decideVersion）。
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
  （live-update.js の `result.version === current.version`、ota-state.js の pickAdoptableBundle・片付け・失敗の記録）
- **版名の先頭は `<ストアの版>` のまま**。Capgo のプラグインは major.minor.patch をネイティブの版と比べ、小さいと拒む
- **Sentry の release は版名のまま**（`missririca@<版名>`）。ソースマップの照合がバンドルの単位なので
- 版名の形そのものを変えると、updater の release.ts・compareVersions、ota-publish.mjs、changelog.js を同時に直す必要がある。
  この Plan では**版名の形は変えない**

## 変更内容（項目）

### 項目 1: シェルの指紋とシェルの版

- **対象**: `script/build-shell.mjs`、`script/ota-publish.mjs`、`script/lib/`（新しい純関数）
- build-shell が、シェルのコードだけのハッシュ `shellHash` を求めて ririca-assets.json に書く。
  対象は `www/` から `vite/`・ririca-assets.json・changelog.json・data/server-list.json・ソースマップを除いたもの
  （launcher の JS・CSS・index.html・sentry.js・画像など）。並びを固定して sha256 を取る
- シェルの版 `shellRevision`（ストアの版ごとの整数）を足す。同梱のビルドは 0。
  ota-publish は、同じストアの版の直前の release の `shell.hash` と比べ、変わっていれば +1、同じならそのまま引き継ぐ
- release のメタデータの `shell` に `hash` と `revision` を足す。`--shell-revision` で手で上書きできるようにする（取り違えの救済用）
- 版名（バンドル）の採番は今のまま

### 項目 2: 更新サーバー

- **対象**: `updater/src/types.ts`・`release.ts`・`index.ts`
- Release の `shell` に `hash?`・`revision?` を足し、validateRelease が捨てないようにする（今は決まった項目だけで組み直している）
- `/check` の応答に、選んだ版の `shell: { hash, revision }` を載せる。項目が無い古い release（`ota/2.0.2-2.0.3` から出したもの・移行前の版）は載せない
- 端末は「載っていない＝シェルも変わったかもしれない」とみなす（項目 3）

### 項目 3: 端末の案内の出し分け

- **対象**: `src/shell/live-update.js`、`src/shell/launcher.js`、`src/shell/ota-progress-view.js`
- 適用したシェルの指紋を localStorage（例 `ririca:appliedShellHash`）に覚える。案内の決め方は純関数に切り出してテストする:

  | 前に適用したシェル | 今のシェル | 使っている画面の版 | 案内 |
  |---|---|---|---|
  | 指紋が違う・覚えていない | — | — | 「アプリを更新しました（<シェルの版>）」＋チェンジログへの「›」（今と同じ） |
  | 指紋が同じ | — | 変わった | 要オーナー確認 2 |
  | 指紋が同じ | — | 変わらない | 何も出さない |

- announce（古いシェルが出す「新しい版を用意しました」）も、`/check` の `shell.hash` が今と同じなら、
  使っている画面が変わるときだけ出す（文言は「<サーバー名> 用の画面を更新しました。再読み込みすると反映されます」など）。
  使っていない variant だけが変わった版は、裏で切り替えて何も言わない
- 裏で variant・言語を取って切り替えるとき（launcher.js の「…用の画面を用意しました」）、版名が新しくなっても
  シェルの指紋が同じなら「アプリを更新しました」を出さない（今は出る見込み）
- ロールバックの案内（「更新をうまく開けなかったため…」）は今のまま

### 項目 4: 版の見せ方

- **対象**: `src/shell/launcher.js`（Riricaメニューの「アプリの版」・3 本指の診断）、フィードバックのフォーム
- Riricaメニューの版の表示を 2 段に分ける: アプリの版（シェルの版。見せ方は要オーナー確認 1）と、
  使っている画面の版（variant 名と frontend の版）。バンドルの版名は「詳細」に出す（不具合の報告で使うため）
- 診断・フィードバック・Sentry のイベントには、バンドルの版名・シェルの版・画面の版の 3 つを載せる
  （Sentry はタグ `shell_revision` を足す。release 名は変えない）
- User-Agent の `MissRirica/<版名>` は変えない（サーバー側のログで版を追えるようにしておく）

### 項目 5: 更新ログの分離

- **対象**: `CHANGELOG.md`、`src/shell/changelog.js`、`script/build-shell.mjs`、`script/ota-publish.mjs`
- CHANGELOG.md はシェルの変更だけを書く。見出しをシェルの版にする（例 `### アプリ 2.0.5（更新 3）`）。
  OTA の版名は見出しから外す（同じシェルの版を複数の版名で配るため）
- 画面の更新は別の記録にする。作り方は要オーナー確認 3。推奨は自動生成: ota-publish が、直前の release の catalog
  （variant ごとの frontend の版）と今回の差分から「追加・作り直し・削除」を求め、`changelog-variants.json` のような
  データに追記してから build-shell を呼ぶ（同じバンドルに入る）。手で書く必要がなくなる
- Riricaメニューのシステムメッセージのタブ: 「アプリの更新」と「画面の更新」を切り替えて見られるようにする
- 既存の項目（2026-12-17 まで）は書き換えない。changelog.js は古い見出し（`### OTA …`）も読めるままにする

### 項目 6: 文書

- `CLAUDE.repo.md`（ライブアップデートの「版の付け方」「配信の手順」、CHANGELOG の書き方）、knowhow `capacitor-updater-self-hosted.md`、
  add-frontend-variant スキル（OTA の手順で CHANGELOG を手で書かなくてよくなる）、`docs/design.md`（案内の文言の方針）

## 影響範囲

- シェル（src/shell）・ビルドと配信のスクリプト・updater（デプロイが要る）・CHANGELOG の書き方
- ストア 2.0.4・2.0.5 の端末: 項目 3 の出し分けは、これを含む OTA を取り込んだあとの更新から効く。
  最初の 1 回（この機能を入れた OTA）はシェルの更新なので、今までどおり「アプリを更新しました」を出す（それで正しい）
- `ota/2.0.2-2.0.3` から出す 2.0.2・2.0.3 の端末: 何も変えなければ今の案内のまま（要オーナー確認 4）。
  updater は項目の無い release を今までどおり受け付ける
- 次のストアの版（2.0.6 以降）の同梱のシェルに入れば、同梱の時点から出し分けが効く

## テスト方針

- 純関数のテスト（node:test）: シェルの指紋（対象外のファイルを変えても変わらない・シェルの JS を 1 文字変えると変わる）、
  シェルの版の採番（直前と同じなら引き継ぎ・違えば +1・直前が無ければ 0・ストアの版が変われば 0 から）、
  案内の決め方（項目 3 の表の各行と、覚えていない端末）、changelog.js（新旧の見出し）、画面の更新ログの差分（追加・作り直し・削除）
- updater（vitest）: 項目のある release・無い release の登録と `/check` の応答
- 手元の確認: `updater` を wrangler dev で動かし、iOS シミュレータで (1) 画面だけの版 → 案内なし（使っている画面なら要オーナー確認 2 の動き）、
  (2) シェルを変えた版 → 「アプリを更新しました」、を順に配って確かめる（CLAUDE.repo.md「手元での確認」の手順）
- 本番: 最初の OTA は beta で出し、TestFlight / App Distribution の端末で確かめてから promote

## 破壊的変更の許容範囲

- release のメタデータ・`/check` の応答・ririca-assets.json は項目を足すだけにする（古いシェル・古い release と行き来できること）
- CHANGELOG の見出しは新しい形に変えてよい。ただし既存の項目は書き換えず、古い形も読めるままにする

## 要オーナー確認

1. **利用者に見せるシェルの版の形**:
   (a) 「2.0.5（更新 3）」（推奨。ストアの版と、その上の何回目の更新かが分かる）
   (b) 「2.0.5.3」（短いが、ストアの版と見分けにくい）
   (c) 版名のまま（`2.0.5+ota.20261218.1`）にして、画面だけの更新では案内しないことだけを変える
2. **使っている画面（variant）だけが更新されたときの案内**:
   (a) 何も出さない
   (b) トーストは出さず、システムメッセージの控えにだけ残す（推奨。気づかせないが、あとから追える）
   (c) 短いトースト「misskey.io 用の画面を更新しました」を出す
3. **画面の更新ログの作り方**: (a) ota-publish が差分から自動で作る（推奨） (b) CHANGELOG.md に手で別の見出しを書く
4. **`ota/2.0.2-2.0.3` に入れるか**: 2.0.3 以前には新機能を入れない方針なので、入れない（推奨。2.0.2・2.0.3 の端末は今の案内のまま）

## 完了条件

- [ ] `npm test`・`npm run lint`・`cd updater && npm test && npm run typecheck` が通る
- [ ] 画面だけを変えた版を配ると、使っていない画面なら何も出ず、使っている画面なら要オーナー確認 2 の動きになる（シミュレータで確認）
- [ ] シェルを変えた版を配ると「アプリを更新しました」とシェルの版が出て、「›」でアプリの更新ログの項目へ移る
- [ ] 項目の無い古い release（`ota/2.0.2-2.0.3` から出したもの）が今までどおり登録でき、2.0.2・2.0.3 の端末に届く
- [ ] Sentry のイベントにタグ `shell_revision` が付き、release 名とソースマップの照合は今のまま
- [ ] CLAUDE.repo.md・knowhow・スキルの手順が新しい体系になっている
- [ ] 案内の文言がオーナーの確認を経ている <!-- human-judgment -->

## AI 実装時間見積もり

1〜2 セッション（シェル・スクリプト・updater の実装とテストで 1、シミュレータでの確認と本番の beta 配信で 1）。
