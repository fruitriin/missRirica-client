# 本家 Misskey への Issue の下書き: MFM 属性の補完で TypeError

起票先: https://github.com/misskey-dev/misskey/issues/new?template=01_bug-report.yml
（本家の決まりでは、AI ではなく人間が自分で起票することを勧めている。起票前に、下の再現手順をブラウザで確かめること）

- 見つけた経緯: MissRirica の Sentry（MISSRIRICA-24、Android 1 台・mistems の variant、7 秒で 14 件）
- 既存の Issue: 2026-12-05 に「MkAutocomplete」「reading 'filter' autocomplete」で検索し、該当なし
- 確かめた範囲: 2026-12-05 時点の upstream/develop のコードを読み、`autocomplete.ts` の判定を写したスクリプトで入力ごとの結果を確かめた。
  ブラウザでの再現はまだ行っていない

---

## タイトル

MFM 属性の補完で、未知のタグ名のときに TypeError が出る（`$5.99`・メールアドレスの入力中など）

## 💡 Summary

投稿フォームで、`MkAutocomplete` の mfmParam 補完が既知でないタグ名で開くと、`MFM_PARAMS[props.q.tag]` が undefined のまま `.filter` を呼び、1 打鍵ごとに `TypeError: Cannot read properties of undefined (reading 'filter')` が出ます。

`packages/frontend/src/components/MkAutocomplete.vue`:

```ts
} else if (props.type === 'mfmParam') {
	if (props.q.params.at(-1) === '') {
		mfmParams.value = MFM_PARAMS[props.q.tag] ?? [];   // こちらは ?? [] がある
		return;
	}

	mfmParams.value = MFM_PARAMS[props.q.tag].filter(...); // こちらには無い
}
```

`utility/autocomplete.ts` の判定は、行の中に `$`・`@`・`:` などがあって `.` を含み空白が無ければ mfmParam として開き、タグ名を `text.substring(mfmTagIndex + 2, mfmParamIndex)` で切り出します。そのため `$[` で始まらない入力でも mfmParam 補完が開き、タグ名が MFM_PARAMS に無い値になります。

| 入力中の行 | 補完の種類 | 切り出されたタグ名 | 結果 |
|---|---|---|---|
| `$[spin.x` | mfmParam | `spin` | 正常 |
| `$[spim.x`（タグ名の打ち間違い） | mfmParam | `spim` | TypeError |
| `$5.9` | mfmParam | （空） | TypeError |
| `合計$12.5` | mfmParam | `2` | TypeError |
| `mail@example.c` | mfmParam | `ail@example` | TypeError |
| `いいね:ok:.w` | mfmParam | `いね:ok:` | TypeError |

`.` の直後（`$5.`・`mail@example.`）は params の最後が空文字なので `?? []` の分岐に入り、エラーは出ません。次の 1 文字から出ます。

## 🥰 Expected Behavior

未知のタグ名では補完の候補が空になり、エラーは出ない。

## 🤬 Actual Behavior

入力が続く間、1 打鍵ごとに `TypeError: Cannot read properties of undefined (reading 'filter')` がコンソールに出る（`watch(() => props.q)` から呼ばれる `exec` の中）。投稿そのものはできる。

## 📝 Steps to Reproduce

1. 投稿フォームを開く
2. 本文に `$5.99` または `mail@example.com` と入力する
3. 開発者ツールのコンソールに TypeError が出る

## 💻 Frontend Environment

- Misskey 2026.11.1（upstream/develop でも同じコード）
- 報告元: Android の WebView（Chrome 系）

## 🛰 Backend Environment

（フロントエンドのみの不具合）

## 修正案

`MkAutocomplete.vue` の 310 行目を次のようにする。

```ts
mfmParams.value = (MFM_PARAMS[props.q.tag] ?? []).filter(param => param.startsWith(props.q.params.at(-1) ?? ''));
```

あわせて、`autocomplete.ts` の `isMfmParam` を「`$[` で始まるタグの中にいるとき」だけ真にすれば、`$5.99` やメールアドレスで補完が開くこと自体もなくなる（こちらは挙動の変更を伴う）。

導入: #12803（MFM の属性のオートコンプリート）
