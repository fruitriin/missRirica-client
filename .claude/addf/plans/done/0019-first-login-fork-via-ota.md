# Plan 0019: 同梱に無い fork を、初回ログインで正しく選んで OTA で取得する

## 実装状況: 実装済み・OTA 待ち（2026-12-06 起案・実装。オーナー指示「計画起こして実装して」。残: OTA を配ったあとの本番での確認）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（2.0.4 から同梱を 3 本に絞り、ほかの variant は本番の OTA で取得している）

> きっかけ: 次のストア版で同梱の variant を主要なものに絞り、残りは OTA で取りに行く方針（TODO「同梱を絞る」、www 25 variant・886MB）。
> そのためには、初回ログインの時点で接続先に合う fork を選び、その fork だけを取りに行けなければならない。
> オーナー要望: 取得で待つなら進み具合（%）が分かるとよい。最初の /check は Riricaメニューの画面で一度叩いてもよい。

## 今の作りで足りないこと（2026-12-06 に調べた結果）

1. **初回ログインのときに、OTA で取れる variant の一覧（catalog）を知らないことがある**。ログイン時の判定（launcher.js の detectVariant）は
   「同梱の variant」と「最後の /check の catalog」から選ぶ。インストール直後は /check の結果がまだ無く、同梱だけから選んでしまう
2. **判定の規則は署名済みの版（同梱か OTA）の ririca-assets.json のものしか使わない**。/check の catalog には variantRules が載っているが、
   応答に署名が無いので使っていない。ストア版を出したあとに足した fork は、端末が OTA の版に切り替わるまで見分けられない
3. **取得中の表示に数字が無い**。プラグインはファイルごとに download の percent を通知する（iOS・Android とも）が、棒だけで数字を出しておらず、
   /check・/manifest を待つあいだは 0 のまま止まって見える
4. 起動時の裏での更新（checkForUpdate）と、起動を止めての取得（fetchMissingVariant）が同時に走りうる

## 項目

1. **規則に署名して /check で配る**: ota-publish.mjs が catalog に `signedRules: { keyId, body, sig }` を載せる。
   body は variantRules の JSON の文字列そのもの、sig は OTA の署名鍵（RSA。capgo の鍵と同じ）による RSASSA-PKCS1-v1_5 / SHA-256 の署名（base64）。
   更新サーバーは catalog をそのまま保存して返すので変更しない
2. **シェルで署名を確かめる**: build-shell.mjs が capacitor.config.json の publicKey（PKCS#1）を SPKI に変えて ririca-assets.json の
   `rulesPublicKey` に入れる。シェルは /check の応答の signedRules を WebCrypto で確かめ、通ったときだけ規則を保存して使う
   （確かめられない・crypto.subtle が無い・鍵が違うときは同梱の規則のまま）。規則で選べるのは署名済みの variant だけなので、
   古い署名付きの規則を繰り返し送られても、選ぶ画面が古くなるだけで済む
3. **/check を早めに**: Riricaメニューを出したときに catalog を取り直す（10 分以内に取っていれば省く）。ログインの判定の前にも、
   catalog が古ければ最大 5 秒待って取り直す（通信できなければ手元の情報で選ぶ）。catalog だけの問い合わせで、取得はしない
4. **取得の順番待ち**: OTA の取得（download）を 1 本ずつに並べる
5. **進み具合**: 「準備しています…」→「取得しています NN%」→「開いています…」と段階と数字を出す。順番待ちのあいだは「準備しています…」
6. 文書（CLAUDE.repo.md のライブアップデートの節）とテスト

## やらないこと（別の Plan・作業）

- 同梱する variant を絞ること自体（次のストア版を組むときにオーナーと決める。TODO の「同梱を絞る」）
- 既存の端末で、起動時に選び直した fork を裏で先に取っておくこと（項目 2・3 で規則と catalog が最新になれば、選び直した次の起動で取得する。
  取得の待ちが気になれば足す）

## 完了条件

- 署名の作成と確認の単体テスト（正しい署名・改ざん・別の鍵・壊れた入力）
- lint・test・build:shell が通る
- iOS（capacitor://localhost）で crypto.subtle による確認が通ることをシミュレータで確かめる
- 本番での確認（human-judgment）: 新しい OTA を配ったあと、同梱に無い fork のサーバーに初回ログインして、進み具合を見ながら取得して開く

## 実装の記録（2026-12-06）

- 項目 1〜6 を実装した。署名は script/lib/rules-signing.mjs（ota-publish が catalog.signedRules に載せる）、確認は src/shell/rules-signature.js、
  取得の順番待ち・早めの /check・進み具合は src/shell/live-update.js と launcher.js の showVariantProgress
- 試験: 署名（正しい・改ざん・別の鍵・壊れた入力・subtle 無し）と updaterEvent の読み取りの単体テスト。test 190 件・lint 通過
- iOS シミュレータ（iPhone 17 Pro、同梱は 2026.11.1 だけ）: capacitor://localhost で crypto.subtle の確認が通る。
  dev1（MISTEMS）に初めてログインすると、本番の更新サーバーから mistems を含む版（2.0.3+ota.20261206.3）を取って mistems で開いた
- 途中で見つけた不具合: プラグイン 9.x はイベントを `updaterEvent`（{ type, data }）1 本で送るため、`addListener('download')` には何も届かず、
  「準備しています」のまま % が出なかった。updaterEvent で受けるように直した（src/shell/updater-event.js）

## 関連 Plan（追記）

- [Plan 0022: OTA の差分と配信の作り直し](0022-ota-delta-and-delivery-redesign.md) — 言語ごとの配信で「準備・取得 NN%」の表示を使う
