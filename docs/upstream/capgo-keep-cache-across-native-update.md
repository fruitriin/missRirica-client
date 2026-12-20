# Capgo への修正提案の下書き: ネイティブの更新で差分のキャッシュを消さない

> 状態: **下書き（未提出）**。提出は外部への送信になるため、オーナーの確認を取ってから行う。
> 対象: [Cap-go/capacitor-updater](https://github.com/Cap-go/capacitor-updater) 9.0.1（iOS・Android）
> 手元の手当て: `patches/@capgo+capacitor-updater+9.0.1.patch` の `cleanupObsoleteVersions`（iOS・Android）と `pruneUnreferencedDeltaCache`（iOS のみ）の部分（ネイティブ 2.0.6 から入る）、
> Android の記録による刈り込み `RiricaCachePruner`（ネイティブ 2.0.7 から入る。Plan 0026）。
> Capgo に同等の修正が取り込まれたら、プラグインの版を上げてこの手当てを外す。

## 何が困るか

manifest 方式（ファイルごとの差分更新）では、取得したファイルを差分のキャッシュ `capgo_downloads/<sha256>_<ファイル名>` にも置き、
次の取得で同じハッシュのファイルがあれば取りに行かずにそこから使う（ログの `copy from cache`）。
バンドルのファイルとキャッシュのファイルはハードリンクで共有する（iOS `linkOrCopyImmutableFile`・Android `DownloadService.linkOrCopyImmutableFile`。作れなければコピー）。

ところが、ネイティブのビルドが変わった（ストアの更新）最初の起動で、`cleanupObsoleteVersions` がバンドルをすべて消したうえで、キャッシュもまるごと消す。

- iOS: `CapacitorUpdaterPlugin.swift` の `cleanupObsoleteVersions` → `self.implementation.cleanupDeltaCache(threadToCheck:)`
- Android: `CapacitorUpdaterPlugin.java` の `cleanupObsoleteVersions` → `this.implementation.cleanupDeltaCache()`

そのため、ストアの更新のあと、新しいネイティブ向けのバンドルを取るときは、前の版とまったく同じファイルでも**全部ダウンロードし直す**。
同梱（builtin）に入っていないファイルが多いアプリほど影響が大きい。MissRirica では、同梱に無い画面（フォークの frontend、1 本 1,700 ファイル・20MB 前後）を
使う端末が、ストアの更新のたびにそれを取り直し、その間は別の画面で開くことになる。

キャッシュのファイルは名前が中身の sha256 で、書くときに中身のハッシュを確かめてある（使うときは名前と、空でないことだけを見る）。
ネイティブの版が変わっても中身の正しさは変わらないので、
消す理由は容量の回収だけと考えられる。ところがキャッシュは**同じネイティブの版の間では刈り込まれていない**（取得のたびに増える）ので、
ネイティブの更新が唯一の片付けの機会になっている。

## 提案する修正

1. `cleanupObsoleteVersions` で `cleanupDeltaCache` を呼ばない（バンドルの削除・同梱に戻す処理・版の下限はそのまま）
2. 代わりに、manifest の取得が成功した直後に、どのバンドルからもハードリンクされていないキャッシュのファイルを消す（**iOS**）
   - 対象は名前が `^[0-9a-f]{64}_` のファイルだけ（`partial_`・`work_`・`capgo-link-` の一時ファイルは触らない）
   - リンク数（`attributesOfItem[.referenceCount]`）が 1 なら消す
   - 失敗はログに出して続け、取得そのものは失敗にしない。起動時には刈り込まない

```swift
// CapgoUpdater.downloadManifest の、PENDING を保存した直後
self.pruneUnreferencedDeltaCache()

func pruneUnreferencedDeltaCache() {
    for name in try FileManager.default.contentsOfDirectory(atPath: cacheFolder.path) where Self.isPrunableCacheName(name) {
        let path = cacheFolder.appendingPathComponent(name).path
        let attributes = try FileManager.default.attributesOfItem(atPath: path)
        guard (attributes[.type] as? FileAttributeType) == .typeRegular,
              let links = (attributes[.referenceCount] as? NSNumber)?.intValue, links <= 1 else { continue }
        try FileManager.default.removeItem(atPath: path)
    }
}
```

- キャッシュの上限は「今あるバンドルが使うファイル」になり、同じネイティブの版の間でも増え続けなくなる
- 取得し終えたあとに刈り込むので、新しい版の取得にはキャッシュが効く。取得中の別のバンドルのファイルは、置いた時点でリンク数が 2 になるので消さない
- ハードリンクを作れずコピーになったファイルは、次の取得のあとに消える（キャッシュが効かないだけで、取得は壊れない）
- zip 方式の `cacheBundleFiles` も同じリンクでキャッシュを作るので、同じ刈り込みが使える（MissRirica は manifest 方式だけを使うため未確認）

### Android ではリンク数で刈り込めない

Android はアプリにハードリンクの作成を許さない（SELinux。エミュレータ API 35 で、アプリの `cacheDir`・`filesDir` のどちらの中でも `ln` が Permission denied）。
`DownloadService.linkOrCopyImmutableFile` は `Os.link` の失敗でコピーに落ちるので、キャッシュのファイルのリンク数は常に 1 になる。
同じ刈り込みを入れると、取ったばかりのファイルのキャッシュまで全部消える（試したところ「kept 0, removed 4」になった）。
Android で刈り込むなら、リンク数ではなく別の印が要る。考えた案は 2 つあった:

- manifest の取得ごとに、使った・書いたキャッシュのファイルの更新時刻を新しくし（`setLastModified`）、取得の成功後に取得の開始より古いものを消す
  （前の版にしか無いファイルもキャッシュから消える。ロールバック先の版のファイルも消えるので、戻したあとの取得でまた取りに行く）
- バンドルごとに、使うキャッシュの名前（平文のハッシュ）を記録し、残っているバンドルの記録に無いものを消す

MissRirica は 2 つめを入れた（ネイティブ 2.0.7 から）。

1. `DownloadService.handleManifestDownload` で manifest のエントリを検証し終えた直後（何かを取りに行く前）に、各エントリのキャッシュの名前
   （`<平文の sha256>_<名前>` と brotli の旧名）とファイル名を `filesDir/ririca_cache_refs/<id>.attempt` に書く（一時ファイルから名前を変える）
2. `CapgoUpdater.finishDownload` でバンドルを PENDING として保存した直後に、`<id>.attempt` を `<id>.refs` に変え、刈り込みを予約する。
   プラグインの `delete()` が成功したときも予約する（数秒待ってまとめて 1 回だけ実行する）
3. 刈り込みは、`list(false)`（ディスクにあるバンドル）と current・next・fallback の記録、24 時間以内の取得の途中（`.attempt`）の記録の和を残し、
   それ以外の `^[0-9a-f]{64}_` のファイルと、残さないバンドルの記録を消す。次のときは何も消さない:
   - ほかの取得が続いている（WorkManager の `capacitor_updater_download` に終わっていない仕事がある）
   - ディスクにバンドルが 1 つも無い（ネイティブの更新の直後。次の取得がキャッシュを使い回すため）
   - ディスクにあるバンドルに記録が無い（この手当ての前に取ったもの）
   - 10 分以内に書かれたファイルは消さない
4. 消すのはキャッシュのファイルと記録だけで、バンドルは触らない。Android のキャッシュはバンドルのファイルのコピーなので、消し過ぎても起動は欠けず、次の取得で取りに行くだけになる

```java
// CapgoUpdater.finishDownload の、PENDING を保存した直後
if (isManifest) {
    RiricaCachePruner.markComplete(this.context(), id);
    RiricaCachePruner.schedule(this, this.context(), "download");
}
```

Capgo に提案するなら、記録は `DataManager` が取得の間だけ持っている manifest をバンドルの BundleInfo か別のファイルに残す形のほうが自然だと考えられる。

## 手元での確かめ

手元の更新サーバー（wrangler dev）・開発用の鍵で、同梱に無い variant（約 800 ファイル）を使う状態にしてから、ビルド番号だけを変えて上書きインストールした（2026-12-18）。

| | ストアの更新の前（初回の取得） | ストアの更新のあとの取得 |
|---|---|---|
| iOS シミュレータ（iOS 26.5） | ダウンロード 799 件 | ダウンロード 3 件・`copy from cache` 800 件。刈り込みは 803 件を残し 1 件（前の版だけのファイル）を消した |
| Android エミュレータ（API 35） | ダウンロード 803 件 | ダウンロード 4 件 |

iOS の刈り込みのあと、キャッシュのファイルはすべてリンク数 2（今のバンドルが使うファイル）だった。詳細は MissRirica の knowhow `capacitor-updater-self-hosted.md`。

### Android の記録による刈り込み（2026-12-20、Plan 0026）

手元の更新サーバー・開発用の鍵・`--variants 2026.11.1,mistems,io`（同梱は 2026.11.1 だけ）で、missririca-dev エミュレータ（API 35）のデバッグビルドに OTA を 11 本続けて取らせた。
mistems と io を「使う」状態にし、途中で io を外し（アカウントを消したのに当たる）、mistems の JS を書き換えた版（フォークの版上げに当たる）を 3 回出した。

| 場面 | 結果 |
|---|---|
| mistems・io を足した版の取得 | ダウンロード 1,564 件。キャッシュ 1,566 件・27MB |
| mistems の版上げ（適用前。今の版が古い mistems を使う） | ダウンロード 499 件。古い mistems の 799 件は全部残った |
| io を外した版の取得・その次の版の適用 | io の 764 件は、io を含むバンドル（ひとつ前の版）が残る間は残った |
| io を含む最後のバンドルを片付けで消した直後 | 1,262 件・14.5MB を消した（io の 764 件と古い mistems の 495 件ほか）。キャッシュ 807 件・13.8MB |
| 取得の途中でプロセスを止め、取り直す | 止めたときに 211 件まで取得、取り直しのダウンロードは 320 件（途中までのキャッシュを使った）。今の版と取得した版の vite/ の全 1,567 ファイルのハッシュは manifest と一致 |
| notifyAppReady を呼ばない版でロールバック | 戻った版で起動し、次の版の取得はダウンロード 1 件 |
| ストアの更新（versionCode だけ変えた上書きインストール） | バンドルは全部消え、キャッシュ 810 件は残った。同じ版の取り直しはダウンロード 0 件 |

最初の実装では、ストアの更新の直後に片付けの `delete()` が刈り込みを予約し、バンドルが 1 つも無いのでキャッシュをすべて消せる状態になっていた（このときは 24 時間以内の取得の途中の記録が残っていたため、たまたま消えなかった）。
「ディスクにバンドルが 1 つも無いときは何も消さない」を足して、記録を消したうえで確かめ直した。

