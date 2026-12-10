# Capgo への修正提案の下書き: Android の取得の進み具合が 70% で止まる

> 状態: **下書き（未提出）**。提出は外部への送信になるため、オーナーの確認を取ってから行う。
> 対象: [Cap-go/capacitor-updater](https://github.com/Cap-go/capacitor-updater) 9.0.1（Android）
> 手元の手当て: `patches/@capgo+capacitor-updater+9.0.1.patch` の `DownloadService.java` の部分（ネイティブ 2.0.5 から入る）。
> Capgo に同等の修正が取り込まれたら、プラグインの版を上げてこの手当てを外す。

## 何が困るか

`download` イベントの `percent` は、取得（10〜70）・取得後の処理（71〜100）を 1 本の数字で表す。
iOS の `CapgoUpdater.swift` は取得の割合を 10〜70 に**線形に縮める**。

```swift
private func calcTotalPercent(percent: Int, min: Int, max: Int) -> Int {
    return (percent * (max - min)) / 100 + min
}
// manifest: 済んだファイル数 ÷ 全ファイル数 を 10〜70 に縮める
let percent = self.calcTotalPercent(percent: Int((Double(completedFiles) / Double(totalFiles)) * 100), min: 10, max: 70)
```

Android の `DownloadService.calcTotalPercent` は、同じ割合を 10〜70 に**丸める**（clamp）。

```java
int percent = (int) (((double) downloadedBytes / contentLength) * 100);
percent = Math.max(10, percent);
percent = Math.min(70, percent);
```

このため Android では、

- 最初の 10% のあいだは 10 のまま
- 7 割のファイル（zip ならバイト）が済むと 70 になり、残り 3 割のあいだはイベントが来ない（`setProgress` は増えたときだけ送る）
- 取得し終えると、`CapgoUpdater` の取得後の処理で 71・91・100 と進む

利用者に進み具合を見せるアプリでは、残り 3 割のあいだ 70% で止まって見える。
MissRirica では、4G の回線で数千ファイルの取得をすると、70% のまま数十秒〜数分動かない報告があった（2026-12-10）。
「進み具合が増えなければ打ち切る」作りにしていたアプリ側の待ち時間が、ちょうどここで切れていた。

同じ関数は manifest の取得（`completed / totalFiles`）と zip の取得（`written / totalContentLength`）の両方で使われている。

## 提案する修正

iOS と同じく、10〜70 に線形に縮める。

```java
private int calcTotalPercent(long downloadedBytes, long contentLength) {
    if (contentLength <= 0) {
        return 0;
    }
    double ratio = Math.max(0d, Math.min(1d, (double) downloadedBytes / contentLength));
    return 10 + (int) (ratio * 60);
}
```

- 70 は「取得が済んだ」ときだけになり、iOS と意味がそろう
- 既存の範囲（10〜70）は変わらないので、71 以上（取得後の処理）の意味は変わらない
- イベントの間引き（`setProgress` の「増えたときだけ」）はそのままで、送る回数は最大 61 回

## 手元での確かめ

- `npm install` で patch-package が当たること、`./gradlew assembleDebug` が通ることを確かめた（2026-12-10）
- 実機・エミュレータでの取得の進み具合は未確認（ネイティブ 2.0.5 のビルドで確かめる）
- シェル（`src/shell/ota-state.js` の `progressIsLinear`・`downloadStageOf`）は、iOS とネイティブ 2.0.5 以降の Android では
  `(percent - 10) / 60` を本当のダウンロード率として出し、それより前の Android では 70 を「7 割以上済み」と出す
