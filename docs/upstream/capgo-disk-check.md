# Capgo への修正提案の下書き: manifest の取得前の空き容量チェック

> 状態: **下書き（未提出）**。提出は外部への送信になるため、オーナーの確認を取ってから行う。
> 対象: [Cap-go/capacitor-updater](https://github.com/Cap-go/capacitor-updater) 9.0.1
> 手元の手当て: `patches/@capgo+capacitor-updater+9.0.1.patch`（`npm install` の postinstall で patch-package が当てる）。
> Capgo に同等の修正が取り込まれたら、プラグインの版を上げてこの手当てを外す。

## 何が困るか

manifest 方式（ファイル単位の差分の更新）の `download()` は、取得を始める前に空き容量を確かめる。
iOS の `CapgoUpdater.swift` の `downloadManifest` は、必要量を次のように見積もる。

```swift
// Check disk space before starting manifest download (estimate 100KB per file, minimum 50MB)
let estimatedSize = Int64(max(manifest.count * 100 * 1024, 50 * 1024 * 1024))
try checkDiskSpace(estimatedSize: estimatedSize)   // 中で 2 倍する
```

manifest にはバンドルの全ファイルを載せる決まり（新しい版のフォルダは空から作る）なので、
ファイル数の多いアプリでは、実際にはほとんどのファイルを同梱の版から再利用する場合でも、
大きな空きを求められる。MissRirica（約 33,000 ファイル）では約 6.3GB の空きが無いと
`insufficient_disk_space` で失敗する。iOS では同梱からの再利用は APFS の複製（clonefile）なので、
実際の増加は 1 版あたり約 9MB だった（2026-12-04、iPhone 17 シミュレータで測定）。

Android（9.0.1）の manifest の取得には事前のチェックが無い（zip の取得にだけ 50MB × 2 のチェックがある）。
そのため Android 側には手当てを当てていない。

## 手元の手当ての中身

1. manifest のエントリに任意の `file_size`（平文のバイト数）を足す（`ManifestEntry.file_size`。無くても動く）
2. 見積もりを実際の大きさから求める（`estimateManifestDownloadSize`。チェックサムの復号はしない）
   - `file_size` があり、`ota-builtin-hashes.json` に同じパス・同じ大きさのファイルがあるもの → 同梱から再利用する見込みとして数えない
   - `file_size` があり、それ以外 → その大きさを数える
   - `file_size` が無いもの → 従来どおり 1 ファイル 100KB
   - 全エントリに 1 ファイル 4KB の管理情報ぶんを足し、最小 50MB（従来と同じ）。`checkDiskSpace` が 2 倍する
3. `file_size` を返さないサーバー（Capgo のクラウドを含む）では、従来とほぼ同じ見積もりになる

ハッシュではなく大きさで「同梱から再利用するか」を推定するのは、見積もりの段階で全エントリの
署名を復号すると、復号が 2 回になって遅くなるため。外れても見積もりがずれるだけで、取得の正しさには影響しない。

## 提出する文面の案（英語。issue → 了承されたら PR）

**Title**: Manifest download asks for ~100KB × file count of free space even when files are reused from the builtin bundle

**Body**:

> `downloadManifest` (iOS, `CapgoUpdater.swift`) estimates the required free space as
> `max(manifest.count * 100KB, 50MB)` and `checkDiskSpace` doubles it. Because a manifest must list every
> file of the bundle, an app with ~33,000 files needs ~6.3GB free before a delta update can start, although
> almost every file is reused from the builtin bundle (an APFS clone on iOS) and the real growth is ~9MB per bundle.
> Devices with less free space fail with `insufficient_disk_space` for a small update.
>
> Proposal: accept an optional `file_size` (plain bytes) per manifest entry and estimate from real sizes:
> entries whose path exists in `ota-builtin-hashes.json` with the same size are expected to be reused and only cost
> metadata; other entries cost their size; entries without `file_size` keep the current 100KB estimate, so servers
> that do not send sizes behave as before. This avoids decrypting signed checksums twice.
>
> We run this as a local patch (diff attached). Happy to open a PR if the approach is acceptable.
> On Android (9.0.1) the manifest path has no pre-check, so nothing changes there.

## 取り込まれたら

- `package.json` のプラグインの版を上げ、`patches/@capgo+capacitor-updater+9.0.1.patch` を消す
- 更新サーバー（`updater/`）が manifest に `file_size` を載せているのはそのままでよい（上流の形に合わせて名前を直す）
- knowhow `capacitor-updater-self-hosted.md` の「空き容量の事前チェック」を書き直す
