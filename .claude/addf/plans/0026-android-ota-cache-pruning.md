# Plan 0026: Android の OTA の差分のキャッシュ（capgo_downloads）を刈り込む

## 実装状況: 未着手

owner_feedback: 待ち
feedback_ask: 案 A（ネイティブだけで、残っているバンドルの manifest が参照するファイルを残す）で進めてよいか、30 日の猶予をどう扱うか
feedback_since: 2026-12-20

> 出典: オーナーの言葉（2026-12-20）「Android 版のダウンロード済みファイルの控えの削除、できないんじゃなくてやってないだけかーい」と、
> 同日の方針「Android の控えの削除は、現在ログイン中のサーバーがなくなったら削除することができればよい。同じフォークのバージョンが上がった物が
> 適用される前に古いバージョンを消して該当フォークなしにならないように気をつけること」。
> 経緯は日記 2026-12-18 夕〜12-19、knowhow `capacitor-updater-self-hosted.md` の「差分のキャッシュをストアの更新をまたいで残す」、
> `docs/upstream/capgo-keep-cache-across-native-update.md` の「Android ではリンク数で刈り込めない」。

## 関連 Plan

- [Plan 0017: 自前のライブアップデート](done/0017-self-hosted-live-update.md) — OTA の仕組みと、端末が使う variant だけを取る設計の元
- [Plan 0022: OTA の差分と配信の作り直し](done/0022-ota-delta-and-delivery-redesign.md) — 安定チャンク名で差分を小さくした（キャッシュが効く前提）

## 目的

Android で OTA の差分のキャッシュ `cacheDir/capgo_downloads` が増え続けないようにします。消してよいのは、端末のどのアカウント
（ログイン中のサーバー）も使わなくなった variant のファイルと、どの版にも残っていないファイルだけです。
同じフォークの新しい版が適用されるまでは、古い版のファイルを消しません。

## 現状の挙動

- manifest の取得で同梱に無いファイルを取ると、バンドルに置いたうえで `capgo_downloads/<平文の sha256>_<ファイル名>` にも置く。
  次の取得は「同梱 → キャッシュ → ダウンロード」の順で探す（既にあるバンドルのファイルは探さない）
- iOS はバンドルとキャッシュがハードリンクで、patch（5d461eae44）の `pruneUnreferencedDeltaCache` が manifest の取得の成功後にリンク数 1 のファイルを消す
- **Android はアプリにハードリンクが許されず（SELinux）、キャッシュは必ずコピーになる**。リンク数が常に 1 なので iOS と同じ刈り込みは使えず、
  patch では刈り込みを入れていない（試したところ取ったばかりのキャッシュまで消えた）。もともと同じネイティブの版の間では刈り込まれておらず、
  9.0.1 はストアの更新のときにまるごと消していたが、patch でそれも外した。そのため今は**増え続ける**（OS が容量の逼迫時に cacheDir を消すことはある）
- Android のキャッシュはバンドルのファイルの**コピー**なので、キャッシュを消してもバンドル（起動に使う中身）は欠けない。キャッシュの役目は次の取得で取りに行かずに済ませることだけ
- プラグインは各バンドルの manifest（平文のハッシュの一覧）を残さない。`DataManager` のメモリに取得の間だけ持ち（`getAndClearManifest`）、
  manifest の `file_hash` は署名つきで、平文のハッシュは `DownloadService` が取得のときに復号して初めて分かる
- シェルの決まり（`src/shell/live-update.js`）:
  - 取得する variant は `neededVariants()`＝台帳のアカウントの `frontendVariant`・30 日以内に使ったもの（`ririca:variantLastUsed`）・既定。
    OTA の版はこの variant だけに絞った manifest で取るので、バンドルの中身はその時点で端末が使う variant だけになる
  - `cleanupBundles()` は builtin・今の版・ひとつ前の版（ロールバック先）・next・取得中の版を残し、ほかの版を消す（取得の途中は何もしない）

## 変更内容（項目・フェーズ）

### 項目1: 刈り込みの判断をどこに置くか（案の比較）

| 案 | 中身 | 使わなくなった variant が消える時機 | フォークの版上げ | ストアの版 |
|---|---|---|---|---|
| **A（推奨）ネイティブだけ・manifest の記録** | 取得のときに平文のハッシュの一覧をバンドルごとに記録し、取得の成功後に「端末に残っているバンドル（list() の全版）の記録」の和に無いキャッシュを消す | variant が `neededVariants()` から外れた後の最初の OTA の取得で新しいバンドルから外れ、その前の版がバンドルから消えた後の取得で消える（variant-watch が毎日配るので数日） | 古い版を含むバンドル（今の版・ロールバック先）が残っている間は消えない | 要（patch） |
| B シェルから残す variant を渡す | A に加え、ネイティブに `pruneDeltaCache({ keepVariants })` の口を足し、シェルがアカウントの削除や起動のときに呼ぶ。manifest のパス（`vite/<flavor>/…`）で variant を引き、残す variant と共有のファイルだけを残す | アカウントを消した直後（`neededVariants()` から外れた時点） | 今の版・next・ロールバック先が参照するファイルのうち、残す variant と共有のものは残す。シェルの判定の誤りがそのまま削除になる | 要（口はネイティブの変更。古いネイティブには口が無いので、シェルは口の有無を確かめて呼ぶ） |
| C 更新時刻 | 使った・書いたキャッシュの更新時刻を新しくし、取得の成功後に取得の開始より古いものを消す | 次の取得の後（variant と無関係に、今回の取得で使わなかったものは全部消える） | ロールバック先だけのファイルも消える（バンドルにコピーがあるので起動は欠けないが、戻した後の取得でまた取る） | 要 |
| D 上限の容量 | キャッシュの合計が上限を超えたら古い順に消す | 上限に達するまで消えない | 今の版のファイルも消えうる | 要 |

- 推奨は A。理由: (1) Android のキャッシュはコピーなので、A で消さずに残る分も、バンドル自体が持っている分の倍を超えない。
  B でアカウントの削除の直後にキャッシュを消しても、同じ variant のバンドルのコピーは次の OTA まで残るので、空く容量は半分にとどまる。
  (2) A は「残っているバンドルが参照するものは消さない」だけで決まり、シェルの判定（30 日の猶予・既定・visitor）を二重に持たない。
  (3) フォークの版上げで、適用前（pending・next）と適用後のロールバック先の間は古い版を含むバンドルが残るので、古い版のファイルが先に消えることがない
- B はオーナーが「アカウントを消したらすぐ空けたい」と判断したときに A の上に足す（その場合も A の「残っているバンドルの記録」を下限にして、それより多くは消さない）
- 「使わなくなった variant」の判定は、シェルの今の仕組み（`neededVariants()`）に合わせる。オーナーの言葉「ログイン中のサーバーがなくなったら」と、
  30 日以内に使ったものも残す今の猶予が食い違うので、猶予を残すかは要オーナー確認 1

### 項目2: 取得のときに平文のハッシュをバンドルごとに記録する（案 A）

- **対象**: `patches/@capgo+capacitor-updater+9.0.1.patch`（Android の `DownloadService.java`・`CapgoUpdater.java`）
- `DownloadService` の manifest の取得で、各エントリの `cacheFile`（`<平文の sha256>_<cacheBaseName>`）と、brotli の旧名 `legacyCacheFile` の名前を集める。
  ファイル名（`file_name`。`vite/<flavor>/…` を含む）も並べて書いておく（案 B を足すときに variant を引くため）
- 取得が成功し、バンドルが PENDING になった直後（`CapgoUpdater` の `saveBundleInfo(id, next)` の後）に、`filesDir/ririca_cache_refs/<bundleId>.txt` へ書き出す。
  一時ファイルに書いてから名前を変える（途中で落ちても半端な記録を残さない）
- バンドルの中（`documentsDir/<id>`）には置かない（WebView から読めるパスに混ぜない）

### 項目3: 取得の成功後にキャッシュを刈り込む（案 A）

- **対象**: 同じ patch。iOS の `pruneUnreferencedDeltaCache` と同じ時機（manifest の取得の成功後）に、Android 用の `pruneDeltaCacheByRecords` を呼ぶ
- 残す集合 = `list(false)` が返す全バンドル（status を問わない。downloading・pending・success・error）＋ `getCurrentBundle()`・`getNextBundle()`・`getFallbackBundle()` の id の記録の和
- 次のときは**何も消さない**（安全側に倒す）:
  - 残す集合のバンドルのうち、builtin 以外で記録が無いものがある（patch を入れる前に取った版。ストアの更新でバンドルは全部消えるので、通常は起きない）
  - ほかの取得が続いている（`DownloadWorkerManager.isVersionDownloading` で今の取得以外の版が取得中）
- 消すのは名前が `^[0-9a-f]{64}_` のファイルだけ（`partial_`・`work_`・一時ファイルは触らない）。さらに、今回の取得を始めた時刻より新しい更新時刻のファイルは消さない
  （並行して書かれたばかりのもの）
- 記録のファイル自体も、`list()` に無いバンドルの分を消す
- 失敗はログに出して続け、取得そのものは失敗にしない。起動時には刈り込まない（バンドルの片付けより先に走らないように）
- 片付け（`cleanupBundles()` の `delete()`）の直後にも刈り込むかは、実装のときに決める（A のままだと、版が消えた後の次の取得まで残る）

### 項目4: Capgo への提案の下書きを更新する

- **対象**: `docs/upstream/capgo-keep-cache-across-native-update.md` の「Android ではリンク数で刈り込めない」
- 案として書いていた「バンドルごとに manifest を保存し、残っているバンドルの一覧に無いハッシュを消す」を、実装した形と確かめた結果で書き直す

### 項目5: knowhow と文書

- knowhow `capacitor-updater-self-hosted.md` の「差分のキャッシュをストアの更新をまたいで残す」に、Android の刈り込みの仕組みと結果を足す
- CLAUDE.repo.md の「ライブアップデート」の patch の説明に 1 行足す

## 影響範囲

- ネイティブ（Android の patch）だけが変わる。**OTA では配れず、ストアの版で配る**。次のストアの版（2.0.7）に入れる候補で、`/store-release` の段 0 の洗い出しにもこの Plan が出る
- iOS は変えない（リンク数の刈り込みのまま）
- 案 B を足すなら、シェル（`live-update.js`）とネイティブの口（patch か、ローカルのプラグイン）が変わる。口はネイティブの変更なのでストアの版で入り、
  シェルは口が無い古いネイティブでは呼ばない
- `npm install` の postinstall で patch が当たる。patch の再生成（`npx patch-package @capgo/capacitor-updater`）で、既存の iOS・進み具合の手当てを落とさないこと

## テスト方針

- Android エミュレータ（`missririca-dev`。`adb emu avd name` で確かめる）と手元の更新サーバー（CLAUDE.repo.md「手元での確認」、開発用の鍵）で、
  同梱に無い variant を 2 本（例 mistems・io）使う状態にし、OTA を 3 本続けて出して取る。毎回、次を数える:
  - `adb shell run-as space.riinswork.missririca ls cache/capgo_downloads | wc -l` と `du -sh`
  - `files/ririca_cache_refs/` の記録の件数と、`list()` のバンドル
  - キャッシュの件数が「残っているバンドルの記録の和」に収まること（増え続けないこと）
- 確かめること（オーナーの方針から）:
  1. **アカウントを消すと、そのサーバーの variant の控えが消える**: io のアカウントを消し（30 日の猶予の扱いは要オーナー確認 1 に従い、試験では `ririca:variantLastUsed` から外す）、
     次の OTA を取る → io の版を含まない新しいバンドル → 片付けで io を含む古い版が消えた後の取得で、`vite/io/` だけにあったハッシュがキャッシュから消える。共有のファイル（絵文字・シェル）は残る
  2. **同じフォークの版上げで、適用前に古いファイルが消えず、適用後に消える**: mistems だけ中身を変えた OTA を取る → pending・next の間、今の版の mistems のファイルがキャッシュに残る
     → 裏に回して切り替え、notifyAppReady まで進む → ロールバック先として前の版が残る間も残る → 前の版が消えた後の取得で消える。どの時点でも mistems の画面が開けること
  3. **取得の途中で裏に回る・ロールバックしても欠けない**: 取得の途中でアプリを裏に回す・プロセスを止める → 戻って取得し直し、刈り込みが走っても今の版と取得中の版のファイルが残る。
     notifyAppReady を呼ばない版（appReadyTimeout）でロールバックさせ、戻った版で mistems が開けること、次の取得でキャッシュが効く（ダウンロード件数が少ない）こと
- ストアの更新をまたいだ再利用（12-18 に確かめた「ダウンロード 4 件」）が崩れないことも、versionCode を変えた上書きインストールで確かめ直す
- 件数は更新サーバーの `GET /files/` の回数で数える（Android の `already cached` は debug ログで logcat に出ない）

## 破壊的変更の許容範囲

キャッシュはあくまで再取得を省く控えなので、消し過ぎても起動は壊れない（次の取得でダウンロードが増えるだけ）。
ただし Android の delete() は同じ版名の取得を取り消すので、刈り込みからバンドルの delete() は呼ばない（キャッシュのファイルと記録だけを消す）。

## 要オーナー確認

1. 「使わなくなった variant」に 30 日の猶予を残すか。今のシェルは、台帳から消えた variant も 30 日以内に使っていれば取り続ける（案 A でも B でも、この判定に合わせる）。
   (a) 今のまま 30 日残す (b) 台帳のアカウントと既定だけにする（シェルの `neededVariants()` の変更。シェルの変更なので OTA でも配れる）
2. 案 A だけで始めるか、アカウントを消した直後に空ける案 B まで入れるか

## 完了条件

- [ ] 案（A・B）と 30 日の猶予の扱いがオーナーに決まっている <!-- human-judgment -->
- [ ] patch に Android の記録と刈り込みが入り、`npm install` で当たる（iOS と進み具合の手当ても残っている）
- [ ] Android のビルド（assembleDebug・assembleRelease〔R8〕）が通る
- [ ] エミュレータで OTA を 3 本取り、キャッシュの件数と大きさが残っているバンドルの分に収まる
- [ ] 確かめること 1〜3 がエミュレータで期待どおり
- [ ] ストアの更新をまたいだ再利用が崩れていない
- [ ] docs/upstream・knowhow・CLAUDE.repo.md を更新した
- [ ] 次のストアの版に入れて公開した <!-- human-judgment -->

## AI 実装時間見積もり

案 A の patch とエミュレータでの確認で 1 セッション。案 B を足すならもう 1 セッション。
