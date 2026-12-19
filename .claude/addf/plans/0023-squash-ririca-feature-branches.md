# Plan 0023: ririca の機能ブランチを機能ごとにまとめ直し、統合の衝突を減らす

## 実装状況: 完了（2026-12-18。作り直した variant は 2.0.6 と OTA で配信済み。最後の完了条件〔次の新しい fork の取り込みで効果を確かめる〕は Plan 0010 の運用で確かめる）

owner_feedback: 回答済み（2026-12-18「0023 以降の修正を全部終わらせて」。いま着手して 2.0.6 に合わせる・項目 1 の表のとおり・force push 了承・STABLE_CHUNKS の 2 コミットは入れずに残す）

> 出典: 2026-12-18 のオーナーの質問「新しい variant の取り込みやバージョンアップ対応のとき、コンフリクトはどれくらい起きる？
> ririca カスタムをスカッシュしたらマイグレーションしやすくなる？」→ 機能ごとにまとめる案を答えたところ「Plan に起こして」。

## 関連 Plan

- [Plan 0009: マルチ frontend 同梱](done/0009-multi-frontend-variants.md) — variant の統合（cherry-pick 方式）とビルドの仕組みの元
- [Plan 0022: OTA の差分を小さくする](done/0022-ota-delta-and-delivery-redesign.md) — 全 variant の作り直しを伴う。作り直しの時期を合わせられる
- [Plan 0010: variant の作り直しの自動化](0010-variant-telemetry-and-update-tickets.md) — 衝突が減ると、毎日の自動の作り直しが止まりにくくなる
- [Plan 0024: シェルの更新とフォーク・バージョンの更新を分けて案内する](0024-shell-and-variant-versioning.md) — 全 variant の作り直しの OTA は「フォーク・バージョンだけの更新」になる。0024 が先に入っていれば「アプリを更新しました」と出さずに配れる

## 目的

fork（misskey4ririca）の `ririca/*` 機能ブランチを、試行錯誤のコミットを畳んで機能ごとの少数のコミットにまとめ直し、
新しい fork の取り込みと、既存の variant のバージョンアップのときに手で解く衝突を減らす。
CLAUDE.repo.md の「機能ブランチは意味のあるコミットに圧縮しておく」という既存の決まりに戻すことでもある。

## 現状の挙動

- 統合（`script/ririca-統合.sh`）は、`upstream/develop..origin/ririca/<branch>` を **1 コミットずつ** cherry-pick する。
  同じ場所を何度も直したコミットは、ベースごとにその回数だけ衝突する
- 2026-12-18 時点のコミット数（upstream/develop から）:

  | ブランチ | コミット | 変更ファイル |
  |---|---|---|
  | instance-origin-decouple | 1 | 1 |
  | standalone-frontend | 13 | 11 |
  | store-compliance | 1 | 4 |
  | token-signin | 11 | 6 |

- 同じファイルを何度も触っているもの（衝突が重なる原因）:

  | ファイル | コミット | 中身 |
  |---|---|---|
  | `MkPostForm.vue`・`MkStandaloneServerIcon.vue` | 4 | サーバーアイコンの位置の試行錯誤（592f617bdc → bd81e40be3 → e3df954676 → 06aeb5ec87） |
  | `share.vue` | 3 | 閉じるボタン・min-height・フォーカス（a7c3e43b72・70715302d8・f735575856） |
  | `accounts.ts` | 7 | token-signin のアカウントメニュー |
  | `ririca-bridge.ts` | 5 | 同上 |

- 実績（2026-12-16〜17）: 既存の variant の作り直しは rerere（`.git/modules/misskey/rr-cache`、98 件）でほぼ自動。
  新しい fork では、develop に近いベース（LTN・type4ny）で 2〜4 ファイル、古いベース・別系統（CherryPick・hataskey）で 6〜10 ファイルを手で解いた。
  LTN・CherryPick・hataskey のいずれの報告にも「MkPostForm.vue（3〜4 段）」が出ている
- 衝突の量は、ベースが develop からどれだけ離れているかでほぼ決まる（26 コミットを当てて止まった hunk: 本家 2026.11.0 で 0、2025.10.2 で 16、CherryPick 4.17 で 21）。
  まとめ直しで減らせるのは「同じ場所の重複」の分で、版の差の分は減らない

## 変更内容（項目・フェーズ）

### 項目 1: まとめ方を決める

まとめすぎない。ベースに無い機能（`telemetry.ts`・`analytics.ts`・ストレージ永続化のバナー〔`@/utility/storage.js`〕）は、
今はそのコミットだけを飛ばしている。1 本にまとめると、ほかの変更と一緒に止まって手で外すことになるため、**ベースによって有無が変わるものは独立のコミットに残す**。

案（オーナー確認）:

| ブランチ | まとめたあと | 元のコミット |
|---|---|---|
| instance-origin-decouple | そのまま 1 本 | 549eb2a606 |
| store-compliance | そのまま 1 本 | 108e7a8803 |
| standalone-frontend | ① SW の登録を止める | 309247dd53 |
| | ② サーバーのテレメトリを止める（telemetry.ts） | cd4a98351f |
| | ③ サーバーの解析を止める（analytics.ts） | 2dd6188441 |
| | ④ カスタム絵文字の画像の取得先 | b3cbb7d8ac |
| | ⑤ 共有ページ（閉じるボタン・min-height・フォーカス） | a7c3e43b72・70715302d8・f735575856 |
| | ⑥ サーバーアイコン（ヘッダー・投稿フォーム。最終形 06aeb5ec87 の形だけ） | 592f617bdc・bd81e40be3・e3df954676・06aeb5ec87 |
| | ⑦ 共有を投稿ダイアログで開く | 1c1e1a3ee8 |
| | ⑧ hidden ソースマップ（vite.config.ts） | 69bda8c18a |
| token-signin | ① サインインの入口をシェルに委ねる | 2c1f53f093 |
| | ② アカウントメニュー（台帳・サーバー見出し・Riricaメニューへ戻る） | ac47d61212・7e7f70837b・66e5f2e77b・579846f551・3ea639837b・0ee1684c6b・3399fe2412 |
| | ③ 設定の画面（通知設定への導線・メール未設定の警告） | 3ca32f62e7・5de9229c15 |
| | ④ ストレージ永続化のバナーを出さない | 104c3c5eec |

26 本 → 14 本。衝突が重なっていたサーバーアイコン（4 → 1）・共有ページ（3 → 1）・アカウントメニュー（7 → 1）が 1 回で済む。

- 未 push の STABLE_CHUNKS の 2 コミット（56fff6a193・c48fd719d4、Plan 0022）の扱いも決める（まとめ直しの前に origin に載せるか、別に残すか）
- 合わせて、まとめ直すコミットの中で衝突しにくい書き方に直せるところは直す（import を既存の行に混ぜず別の行で足す、など。
  CherryPick の考察〔2026-12-17〕で `standalone-share.ts` の `misskey-js` の型の import が fork 系統で引っかかると分かった → `import type` にする）

### 項目 2: まとめ直す

- 各ブランチの今の先頭に backup ref を切る（`backup/ririca-<branch>-20261218` など。push もする）
- `git rebase -i` は使えないので、`git reset --soft` と `git commit` を組み合わせるか、新しいブランチに `git checkout <最終形> -- <paths>` で積み直す。
  **最終形のツリーが元の先頭と完全に一致すること**を `git diff <backup> <new>` が空であることで確かめる
- fork の `ririca/*` を force push する（オーナーの了承を得てから。日常の force push の許可は `ririca-main-*`・`base-*` に対するもの）

### 項目 3: 全 variant を作り直し、rerere の記録を取り直す

- rerere の記録は衝突の形に結び付いているので、まとめ直すと今の 98 件の多くが当たらなくなる。**一度だけ全 variant の衝突を解き直す**
- 解き直すときは、旧統合ブランチ（`origin/ririca-main-<flavor>`）を見本にする（add-frontend-variant スキルの「統合が止まったとき」）。
  統合後のツリーが、まとめ直す前の統合ブランチと（版の文字列を除いて）同じになることを `git diff` で確かめる
- 各 variant の積み直しの手直し（io・juice・hanami・cherrypick・yodangang・hataskey・type4ny・ltn の注記）は、そのまま積み直す
- tarball から作った base（ltn・type4ny）は base そのものは変わらない
- 古い rr-cache は消さずに残す（記録が増えるだけで害はない）

### 項目 4: 効果を測る

- 作り直しのときに、variant ごとの「止まったコミット数・手で解いた hunk 数」を記録する
- 次に新しい fork を取り込むとき（または古いベースの variant を 1 本、試しに作り直すとき）、まとめ直す前の実績（LTN 4・CherryPick 6・hataskey 10 ファイル）と比べる

## 影響範囲

- fork（misskey4ririca）の `ririca/*` 4 ブランチの履歴（force push）
- 全 41 variant の統合ブランチ `ririca-main-*`（作り直し・force push）と `frontends/<flavor>/`
- OTA: 全 variant のハッシュが変わるので、次の OTA は数百 MB になる（2026-12-08 の 341.8MB と同程度）。Plan 0022 の STABLE_CHUNKS が入っていれば小さくなる
- missRirica-client 側のコードは変わらない（script/flavors.json の注記と、add-frontend-variant スキルのコミットの一覧の更新だけ）

## テスト方針

- まとめ直す前後で、4 ブランチそれぞれの先頭のツリーが同じであること（`git diff` が空）
- 全 variant の作り直し後、統合ブランチのツリーがまとめ直す前の統合ブランチと版の文字列以外で同じであること
- `npm run build:shell`・`npm test`・`npm run lint` の通過
- visitor で代表のサーバー（本家・io・MISTEMS・CherryPick・LTN）が期待の variant で開くこと（Playwright）

## 破壊的変更の許容範囲

- fork の `ririca/*` の履歴は書き換えてよい（オーナーの了承を得てから force push）。backup ref を残す
- 利用者への影響はない（画面の中身は変わらない。OTA の大きさだけ）

## 要オーナー確認

1. 着手の時期: 次の全 variant の作り直し（GA を止める fork のコミット 2dd6188441 を全 variant に入れるとき、Plan 0022 の STABLE_CHUNKS を入れるとき）に合わせてよいか
2. 項目 1 のまとめ方の単位でよいか
3. `ririca/*` 4 ブランチの force push の了承
4. STABLE_CHUNKS の 2 コミット（未 push）を先に origin に載せるか

## 完了条件

- [x] 4 ブランチをまとめ直し、先頭のツリーが元と同じことを確かめて force push した（backup ref あり）
- [x] 全 variant を作り直し、統合ブランチのツリーがまとめ直す前と同じであることを確かめた
- [x] build:shell・test・lint が通った
- [x] add-frontend-variant スキルと CLAUDE.repo.md のコミットの記述（`ririca/*` のコミットのハッシュを挙げている箇所）を新しいハッシュに直した
- [x] variant ごとの止まった数・hunk 数を記録した
- [ ] 次の新しい fork の取り込みで、手で解く量がまとめ直す前より減ったことを確かめた <!-- human-judgment -->

## AI 実装時間見積もり

- 項目 1〜2: 1〜2 時間
- 項目 3: 41 variant の作り直しで半日ほど（ビルドの時間が大半。衝突の解き直しは旧統合ブランチを見本にできる）
- 項目 4: 作り直しと次の取り込みに合わせて随時

## 実装記録（2026-12-18）

### まとめ直し（項目 1・2）

- standalone-frontend（13 → 8）・token-signin（11 → 4）を、元の親（db7fd63d2a・f4700c46aa）の上に機能の順に cherry-pick して積み直した。
  instance-origin-decouple（549eb2a606）と store-compliance（108e7a8803）は 1 本のままで変えていない
- 先頭のツリー: token-signin は `git diff` が空。standalone-frontend は standalone-share.ts の `import * as Misskey` → `import type * as Misskey` の 1 行だけが違う
- backup ref: `backup/ririca-<branch>-20261218`（4 本、origin にも push）
- 新しいハッシュ: SW 8689416b1f・テレメトリ 1f0f9e590b・解析 f997269183・絵文字 d6d4582132・共有ページ bde0abd8df・サーバーアイコン 03d1bfacf0・共有ダイアログ 4fb39589bd・ソースマップ 1af08029d2（standalone-frontend の先頭）／
  入口 08abda0992・アカウントメニュー 6e9b5dc38a・設定の画面 f60ef84c94・ストレージ永続化のバナー 0bdd1c05fb（token-signin の先頭）
- STABLE_CHUNKS の 2 コミット（56fff6a193・c48fd719d4）は入れていない。手元のブランチ `ririca/standalone-frontend`（worktree `../misskey4ririca-wt-standalone`。旧履歴の 06aeb5ec87 の上）に残したまま

### 全 variant の作り直し（項目 3）

- ベースは前回の統合と同じコミット（旧 `ririca-main-<flavor>` の最初の統合コミットの親）に固定した。ベースを同時に進めると、まとめ直しの影響とベースの更新が混ざって確かめられないため
  （各 fork の最新への追従はいつもの作り直し〔Plan 0010〕で行う）
- 41 本中 31 本は自動で通り、10 本（io・tempura・nijimiss・haibala・signalsky・ltn・cherrypick・yodangang・hataskey・2025.12.2）が止まった。
  ほぼすべてがサーバーアイコン（MkPostForm.vue。4 回の試行錯誤が 1 回になったので、衝突の形が変わった）。旧統合ブランチの中身を当てて rerere に記録し、
  2 回目の通しでは 41 本とも人手なしで通り、ツリーは 1 回目と一致した（rr-cache 98 → 107 件）
- 手直しコミット（io 3・nijimiss・hanami 2・juice・signalsky・ltn・type4ny・cherrypick・yodangang・hataskey）は旧統合ブランチから積み直した
- 旧統合ブランチとのツリーの差（版の文字列は同じ）: 全 variant で analytics.ts（f997269183。これまで全 variant に入っていなかった）、
  CherryPick 系以外で standalone-share.ts の import type。ほかに次の 3 つ:
  - io・nijimiss: ベースに analytics.ts が無いので、追加の新しいファイルとして入る（どこからも import されない。telemetry.ts が古いベースで入るのと同じ扱い）
  - 2026.6.0・2026.5.4: visitor の「このサーバーに登録」ボタンにも v-if が付く（2026-12-17 に resolve-flavor.py が data-cy-signup に対応した分。前回のビルドでは standalone でも出ていた）
  - 2025.12.2: 前回の統合に紛れ込んでいた packages/backend/src-js/ の 948 ファイル（生成物）が入らない
- resolve-flavor.py の data-cy-signup の当て方を `@click="signup()"` のボタンに限った（maniakey は「タイムラインを見てみる」にも data-cy-signup を付けていて、隠れてしまうため）
- 41 本とも build-flavor-only.sh でビルドが通り、build:shell（41 variant）・npm test（417 件）・lint が通った。旧成果物は `frontends.bak/20261218-pre-0023/`

### 止まった数・hunk 数（項目 4）

| variant | 1 回目に止まったコミット | 手で解いた hunk |
|---|---|---|
| io | サーバーアイコン・アカウントメニュー | 3（MkPostForm 1・accounts.ts 2） |
| tempura | サーバーアイコン | 1 |
| haibala・signalsky・hataskey | サーバーアイコン | 各 2 |
| cherrypick | サーバーアイコン・手直し（standalone-share.ts の import） | 3 |
| ltn | サーバーアイコン | 1 |
| nijimiss・yodangang・2025.12.2 | サーバーアイコン | 0（io・cherrypick・haibala の記録で通った） |
| ほか 31 本 | なし | 0 |

2 回目の通しで、rerere または resolve-flavor.py が自動で解いた衝突（cherry-pick の回数）は、多いもので hataskey 9・cherrypick と yodangang 7・io 9・nijimiss 8、本家の新しい版（2026.11.1・2026.12.0）と多くの fork で 0

