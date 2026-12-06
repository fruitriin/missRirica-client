// チェンジログ（リポジトリ直下の CHANGELOG.md）を Riricaメニューの「システムメッセージ」タブで見せるための処理。
// build-shell.mjs が CHANGELOG.md を parseChangelog で JSON にして www/changelog.json に書き、
// シェルはそれを読んで並べる（2026-12-06 オーナー依頼）。DOM に触れない純粋な関数だけを置く

// 見出しの版の拾い方: 「2.0.3」「2.0.2+ota.20261206.3」と、直前の OTA の版の連番だけを替えた「/ .4」
const VERSION_RE = /(\d+\.\d+\.\d+(?:\+ota\.\d{8}\.\d+)?)|\/\s*\.(\d+)/g;

/** 見出し（「OTA 2.0.2+ota.20261206.3 / 2.0.3+ota.20261206.2」など）に書かれた版の一覧を返す */
export function versionsInHeading(heading) {
	const versions = [];
	for (const match of String(heading).matchAll(VERSION_RE)) {
		if (match[1] != null) {
			versions.push(match[1]);
		} else {
			const previous = versions.at(-1);
			if (previous != null && previous.includes('+ota.')) versions.push(previous.replace(/\.\d+$/, `.${match[2]}`));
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
			const kind = title.startsWith('OTA') ? 'ota' : title.startsWith('ストア') ? 'store' : 'other';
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

/** その版が載っている項目（無ければ null） */
export function findChangelogEntry(entries, version) {
	if (!Array.isArray(entries) || typeof version !== 'string' || version === '') return null;
	return entries.find((entry) => Array.isArray(entry.versions) && entry.versions.includes(version)) ?? null;
}

/**
 * 画面に出す見出し。OTA は「ライブアップデート <版>」にし、版は端末のストアの版（nativeVersion）に合うものを選ぶ
 * （同じ中身を 2.0.2 と 2.0.3 の両方に配っているため。合うものが無ければ最初の版）
 */
export function changelogEntryTitle(entry, nativeVersion) {
	if (entry?.kind !== 'ota') return entry?.title ?? '';
	const versions = entry.versions ?? [];
	const own = typeof nativeVersion === 'string' ? versions.find((v) => v.startsWith(`${nativeVersion}+`)) : null;
	const version = own ?? versions[0];
	return version == null ? entry.title : `ライブアップデート ${version}`;
}
