# Capgo への修正提案の下書き: ネイティブの更新で差分のキャッシュを消さない

> 状態: **下書き（未提出）**。提出は外部への送信になるため、オーナーの確認を取ってから行う。
> 対象: [Cap-go/capacitor-updater](https://github.com/Cap-go/capacitor-updater) 9.0.1（iOS・Android）
> 手元の手当て: `patches/@capgo+capacitor-updater+9.0.1.patch` の `cleanupObsoleteVersions`（iOS・Android）と `pruneUnreferencedDeltaCache`（iOS のみ）の部分（ネイティブ 2.0.6 から入る）。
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
Android で刈り込むなら、リンク数ではなく別の印が要る。案:

- manifest の取得ごとに、使った・書いたキャッシュのファイルの更新時刻を新しくし（`setLastModified`）、取得の成功後に取得の開始より古いものを消す
  （前の版にしか無いファイルもキャッシュから消えるが、前の版のバンドルはそのまま残るので起動には影響しない）
- または、バンドルごとに manifest（平文のハッシュの一覧）を保存し、残っているバンドルの一覧に無いハッシュを消す

MissRirica の手当てでは、Android は 1 だけを入れ、刈り込みはしていない（OS が容量の逼迫時に cacheDir を消すことはある）。

## 手元での確かめ

手元の更新サーバー（wrangler dev）・開発用の鍵で、同梱に無い variant（約 800 ファイル）を使う状態にしてから、ビルド番号だけを変えて上書きインストールした（2026-12-18）。

| | ストアの更新の前（初回の取得） | ストアの更新のあとの取得 |
|---|---|---|
| iOS シミュレータ（iOS 26.5） | ダウンロード 799 件 | ダウンロード 3 件・`copy from cache` 800 件。刈り込みは 803 件を残し 1 件（前の版だけのファイル）を消した |
| Android エミュレータ（API 35） | ダウンロード 803 件 | ダウンロード 4 件 |

iOS の刈り込みのあと、キャッシュのファイルはすべてリンク数 2（今のバンドルが使うファイル）だった。詳細は MissRirica の knowhow `capacitor-updater-self-hosted.md`。
