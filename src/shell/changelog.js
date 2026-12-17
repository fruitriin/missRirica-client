// チェンジログ（リポジトリ直下の CHANGELOG.md）を Riricaメニューの「システムメッセージ」タブで見せるための処理。
// build-shell.mjs が CHANGELOG.md を parseChangelog で JSON にして www/changelog.json に書き、
// シェルはそれを読んで並べる（2026-12-06 オーナー依頼）。DOM に触れない純粋な関数だけを置く
//
// 見出しの書式:
//   - `### ストア 2.0.6（…）` … ストアの版
//   - `### アプリ 2.0.6+ota.1 / 2.0.5+ota.4` … シェル（MissRirica 自身）の更新（2.0.6 から。Plan 0024）。
//     版は n（シェルの更新の番号）までで書き、m（フォーク・バージョンの更新の番号）は書かない。
//     フォーク・バージョンの更新は CHANGELOG.md に書かず、配信のスクリプトが別の記録（changelog-variants.json）に自動で残す
//   - `### OTA 2.0.4+ota.20261217.3 / 2.0.5+ota.20261217.3` … 古い形（2026-12-17 まで）。書き換えずに読めるままにする

import { shellChangelogKey } from './ota-version.js';

// 見出しの版の拾い方: 「2.0.3」「2.0.2+ota.20261206.3」「2.0.6+ota.1」と、直前の古い形の OTA の版の連番だけを替えた「/ .4」。
// 新しい形の n のあとにピリオドなど（文の終わり）が続いてもよいが、`.<数字>` が続く（m まで書いた版名）ときは読まない
const VERSION_RE = /(\d+\.\d+\.\d+(?:\+ota\.(?:\d{8}\.\d+|(?:0|[1-9]\d{0,5})(?!\d|\.\d)))?)|\/\s*\.(\d+)/g;

/** 見出し（「OTA 2.0.2+ota.20261206.3 / 2.0.3+ota.20261206.2」「アプリ 2.0.6+ota.1」など）に書かれた版の一覧を返す */
export function versionsInHeading(heading) {
	const versions = [];
	for (const match of String(heading).matchAll(VERSION_RE)) {
		if (match[1] != null) {
			versions.push(match[1]);
		} else {
			const previous = versions.at(-1);
			if (previous != null && /\+ota\.\d{8}\./.test(previous)) versions.push(previous.replace(/\.\d+$/, `.${match[2]}`));
		}
	}
	return versions;
}

/**
 * CHANGELOG.md を項目の配列にする。書式は「## 日付」「### 見出し」「- 箇条」（字下げした行は直前の箇条の続き）。
 * 返す項目: { id, date, title, kind: 'ota' | 'store' | 'other', versions, items }
 */
export function parseChangelog(markdown) {
	const entries = [];
	let date = null;
	let current = null;
	for (const raw of String(markdown).split('\n')) {
		const line = raw.replace(/\s+$/, '');
		let match;
		if ((match = line.match(/^## (.+)$/)) != null) {
			date = match[1].trim();
			current = null;
		} else if ((match = line.match(/^### (.+)$/)) != null) {
			const title = match[1].trim();
			const kind = title.startsWith('OTA') || title.startsWith('アプリ') ? 'ota' : title.startsWith('ストア') ? 'store' : 'other';
			current = { id: `changelog-${entries.length}`, date, title, kind, versions: versionsInHeading(title), items: [] };
			entries.push(current);
		} else if (current == null) {
			continue;
		} else if ((match = line.match(/^- (.+)$/)) != null) {
			current.items.push(stripInlineMarkup(match[1].trim()));
		} else if ((match = line.match(/^\s+(\S.*)$/)) != null && current.items.length > 0) {
			// 日本語の文の続きなので空白を挟まずにつなぐ
			current.items[current.items.length - 1] += stripInlineMarkup(match[1].trim());
		}
	}
	return entries;
}

// 画面では素の文字として出すので、`コード` の記号だけ外す
function stripInlineMarkup(text) {
	return text.replace(/`([^`]*)`/g, '$1');
}

/**
 * その項目が版に当たるか。版名そのものが載っていれば当たる。新しい形の版名（`2.0.6+ota.3.2`）は n までの `2.0.6+ota.3` で、
 * n = 0 はストアの版 `2.0.6`（同梱と同じシェル）で探す（src/shell/ota-version.js の shellChangelogKey）
 */
export function changelogEntryMatches(entry, version) {
	if (!Array.isArray(entry?.versions) || typeof version !== 'string' || version === '') return false;
	if (entry.versions.includes(version)) return true;
	const key = shellChangelogKey(version);
	return key != null && key !== version && entry.versions.includes(key);
}

/** その版が載っている項目（無ければ null）。版名そのものが載っている項目を先に探す */
export function findChangelogEntry(entries, version) {
	if (!Array.isArray(entries) || typeof version !== 'string' || version === '') return null;
	return entries.find((entry) => Array.isArray(entry.versions) && entry.versions.includes(version))
		?? entries.find((entry) => changelogEntryMatches(entry, version))
		?? null;
}

/**
 * 画面に出す見出し。OTA は「ライブアップデート <版>」にし、版は端末のストアの版（nativeVersion）に合うものを選ぶ
 * （同じ中身を 2 つのストアの版に配っているため。合うものが無ければ最初の版）。
 * 新しい形（`アプリ 2.0.6+ota.3`）は「ライブアップデート 2.0.6（更新 3）」と見せる（シェルの版の見せ方。ota-version.js の shellDisplayVersion）
 */
export function changelogEntryTitle(entry, nativeVersion) {
	if (entry?.kind !== 'ota') return entry?.title ?? '';
	const versions = entry.versions ?? [];
	const own = typeof nativeVersion === 'string' ? versions.find((v) => v.startsWith(`${nativeVersion}+`)) : null;
	const version = own ?? versions[0];
	if (version == null) return entry.title;
	return `ライブアップデート ${displayHeadingVersion(version)}`;
}

// 見出しの版（`2.0.6+ota.3`・古い形の版名）を画面の形にする
function displayHeadingVersion(version) {
	const match = /^(\d+\.\d+\.\d+)\+ota\.(0|[1-9]\d{0,5})$/.exec(version);
	if (match == null) return version;
	return match[2] === '0' ? match[1] : `${match[1]}（更新 ${match[2]}）`;
}

