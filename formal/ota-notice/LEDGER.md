# 台帳: 「アプリを更新しました」の案内（Plan 0024 項目 3）

調べた日: 2026-12-18。対象のコミット: e6f432c65a（ブランチ 2.0）
手順: ~/workspace/formal-bughunt のツールキット（オラクル → 最小モデル → 反例 → 実装で再現 → 感度分析）

## ファイル

| ファイル | 中身 |
| --- | --- |
| `ORACLE.md` | 何をバグとみなすか（O1〜O3）と、その出どころ |
| `OtaNotice.tla` | noticeApplied と ota-version.js の判定を写した TLA+ のモデル。`Fix` で修正案、`Mutant` で感度分析用のバグ |
| `*.cfg` | TLC の設定。下の「機械の結果」の表を参照 |
| `traces/current-told.json` | 修正前の実装のモデルで TLC が出した反例 |
| `../../test/shell/ota-notice-formal.test.mjs` | 反例を実装で再生するテストと、実装の操作の列の総当たり |
| `sensitivity.json` | 感度分析（mutant 6 個）。結果は `sensitivity-result.md` |

## 実行

```bash
FM=~/workspace/formal-bughunt/toolkit/bin
$FM/fm-tlc OtaNotice.tla -c current-no-dup.cfg --expect ok
$FM/fm-tlc OtaNotice.tla -c current-told.cfg --expect violation --trace-out traces/current-told.json
$FM/fm-tlc OtaNotice.tla -c fixed.cfg --expect ok
$FM/fm-tlc OtaNotice.tla -c sanity-shown.cfg --expect violation
node --test ../../test/shell/ota-notice-formal.test.mjs
FM=$FM $FM/fm-sensitivity sensitivity.json
```

（fish では `set FM ~/workspace/formal-bughunt/toolkit/bin`、最後の行は `env FM=$FM $FM/fm-sensitivity sensitivity.json`）

---

## OTA-NOTICE-001: 新しいシェルの案内を出し忘れる（バグ。修正案あり）

- **主張（ドメインの言葉）**: 新しいシェル（n > 0）の版を使い始めたら、前面に出たときに「アプリを更新しました」が出る
- **バグの種類**: O2
- **オラクルの出どころ**: Plan 0024 項目 3 の表（「n が違う → 『アプリを更新しました』」）。利用者から見た形への言い直しは、オーナー未確認
- **実装の観察**
  - `noticeApplied` は、`otaApplied` と印（`otaShellApplied`）を先に書く
  - トーストは `whenVisible` で前面に出るのを待ち、さらに 1.2 秒後に出す
  - `next()` の版はアプリが裏に回ったときに読み直されるので、この起動は前面でないことが多い（コード中のコメントのとおり）
- **環境の仮定**
  - ページの読み込み直し（起動・裏での `next()`・ロールバック）で、前のページの `whenVisible` の待ちとタイマーは消える
  - アプリは裏にいるあいだに終わりうる（OS による終了、利用者のスワイプ）
- **機械の結果**: 修正前の実装のモデルで、`ToldAboutRunningShell` が破れた（反例 3 状態）
- **範囲**: 有限。ストアの版 2 つ（2.0.6・2.0.7）、n ≤ 2、m ≤ 1、古い形の版名なし
- **方法**: TLC による全探索（`current-told.cfg`）
- **反例**
  1. `2.0.6+ota.1.0` が裏で読み込まれる。`otaApplied` と印（n = 1）が書かれ、トーストは前面に出るのを待つ
  2. 前面に出る前にアプリが終わる
  3. 前面で起動する。`otaApplied` が同じ版なので何もしない
  - 結果: 利用者は 1.0 のシェルを使っているのに「アプリを更新しました」を一度も見ていない
  - そのあと `2.0.6+ota.1.1`（m だけの更新）が来ても、`decideUpdateNotice` は `variants` を返すので、n = 1 は二度と案内されない
  - Plan 0024 の前（2.0.5 まで）は、次の OTA で版名が変われば案内が出直していた。**印を入れたことで、取りこぼしが取り戻せなくなった**
- **実装での再現**: `test/shell/ota-notice-formal.test.mjs`
  - TLC の反例を、`noticeApplied` を呼ぶ操作の列として再生し、O2 違反を確かめた（修正前に失敗、修正後に成功）
  - 実装の操作の列の総当たりも、モデルとは独立に同じ種類の違反を見つけた（修正前）
- **修正案**（このブランチの `src/shell/live-update.js`）
  - `shell` の案内のときは、`otaApplied` と印を、トーストを出す瞬間（`whenVisible` のタイマーの中）に書く
  - それ以外（`variants`・`none`・同梱）は今までどおり先に書く
  - モデルの `fixed.cfg` で O1〜O3 とも違反なし（1,160 状態）
  - 実装の総当たり（深さ 4、29,442 通り）でも O1〜O3 が成り立つ
  - 既存のテスト 426 件は通る
- **感度**: O2 は検知できる（mutant 3 個: 修正前と同じく記録を先に書く、`decideUpdateNotice` が n を見ない、修正前の実装のモデル）
- **ドメインへの質問**
  1. O2 の言い直し（「前面で新しいシェルを使っている時点で、その n 以上の案内を一度は見ている」）でよいか
  2. 修正後は、裏で読み込まれて前面に出ないまま何度か読み直されると、前面に出たときにはじめて案内が出る。これでよいか（遅れて出ることはあるが、出し忘れはない）
- **判断**: 保留（オーナーの確認待ち）。2.0.6 で配る前に入れるかを決める
- **固定**: `node --test test/shell/ota-notice-formal.test.mjs`（`npm test` に含まれる）

## OTA-NOTICE-002: 同じシェルの案内を繰り返さない（契約として成立）

- **主張**: ロールバック・取り下げ・同梱へ戻ったあとで同じ n の版に来ても、「アプリを更新しました」は 1 回だけ。n = 0 やストアの版では案内しない
- **バグの種類**: O1、O3
- **オラクルの出どころ**: Plan 0024 コードレビュー L3・L4、項目 3 の表
- **機械の結果**
  - 修正前の実装のモデル: 違反なし（`current-no-dup.cfg`、1,066 状態）
  - 修正案: 違反なし（`fixed.cfg`）
  - 実装の総当たり: 違反なし。2.0.5 の古い形の版名から始める列を含む
- **範囲**: 上と同じ。実装の総当たりは深さ 4 まで
- **感度**: 検知できる（mutant 3 個）
- **気づいたこと**
  - `decideUpdateNotice` は、n が下がるロールバック（`ota.2.0` → `ota.1.1`、`ota.1.0` → `ota.0.1`）でも `shell` を返す
  - それを止めているのは `isNewShellRevision`（印と、n = 0 の判定）
  - Plan 0024 の表の「n が違う → 案内」は、文字どおりには下がる場合も含む。実装の意図は「案内済みの最大の n より大きい」なので、表の書き方を直すとよい
  - `isNewShellRevision` の「n = 0 なら案内しない」は、新しい形の版名だけの経路では冗長だった（印のほうが先に止める）。効くのは古い形の版名から `ota.0.1` へ移る経路だけ。この経路は配る方針の上では起きないが、updater は受け付けるので、判定は残すほうがよい
- **ドメインへの質問**: 表の「n が違う」を「案内済みの最大の n より大きい」に書き直してよいか
- **判断**: 契約として固定（このテストを回帰ガードにする）

## 未検証（今回のモデルとテストに入れていないもの）

| 対象 | 理由・リスク |
| --- | --- |
| 「新しい版を用意しました」（announce）と `otaShellAnnounced` の印 | モデルに入れていない。トーストは即座に出るので、記録と表示のずれは小さいはず |
| フォーク・バージョンの控え（`recordVariantUpdate`） | `otaApplied` を先に書き、控えは非同期の fetch のあとで残す。fetch の途中でアプリが終わると控えが残らない（OTA-NOTICE-001 と同じ型）。トーストではなく控えなので影響は小さい |
| 古い形の版名どうしの案内の重複 | 「これまでどおり」なので対象外にした |
| 配信側の採番（`script/lib/ota-numbering.mjs`） | 読んだだけ。取り下げた release も採番に含めるので n の再利用は起きない。シェルを n = 1 の中身に戻して出すと n = 3 になり、中身は前と同じなのに案内が出る（バグではなく、ドメインに聞く種類のこと） |
| ストアの版の並べ替え（`compareOtaVersions`） | ストアの版を比べないが、呼び出し元（variant-changelog.js・ota-publish.mjs）は同じストアの版に絞ってから並べているので問題なし（読んで確認） |

思いつかなかった種類のバグは、この検査では何にも守られていない。
