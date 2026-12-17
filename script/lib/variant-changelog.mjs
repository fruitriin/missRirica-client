// フォーク・バージョン（variant）の更新ログ（Plan 0024 項目 5、2026-12-18 オーナー回答: ota-publish が差分から自動で作る）。
// script/ota-publish.mjs が、直前の release の variant（版と manifest の断片の sha256）と今回の差分を求め、
// script/variant-changelog.json に追記する。build-shell.mjs はそれを www/changelog-variants.json にしてシェルに渡す
// （Riricaメニューの「システムメッセージ」タブの「フォーク・バージョンの更新」。表示は src/shell/variant-changelog.js）。
// fs にも通信にも触れない純粋な関数だけを置く。
//
// script/variant-changelog.json の形:
//   {
//     "snapshot": { "versions": ["2.0.6+ota.1.1"], "variants": { "<名前>": { "version": "...", "part": "<sha256>" } } },
//     "entries": [ { "date": "2026-12-18", "versions": ["2.0.6+ota.1.1"], "changes": [ { "variant": "io", "change": "updated", "from": "...", "to": "..." } ] } ]
//   }
//   snapshot は最後に配った版の variant（同じストアの版の release が無いとき、差分の起点に使う）。entries は新しい順
// change の種類: added（追加）・updated（frontend の版が変わった）・rebuilt（版は同じで中身が変わった＝作り直し）・removed（外した）

/** 版の variant の要約 { 名前: { version, part? } } を、どちらの形（release の variants・catalog.variants）からでも作る */
export function variantSummary(raw) {
	const out = {};
	if (raw == null || typeof raw !== 'object') return out;
	for (const [name, value] of Object.entries(raw)) {
		if (typeof value === 'string') out[name] = { version: value };
		else if (value != null && typeof value === 'object' && typeof value.version === 'string') {
			out[name] = { version: value.version, ...(typeof value.part === 'string' ? { part: value.part } : {}) };
		}
	}
	return out;
}

/**
 * 2 つの版の variant の差分。名前の順に並べる
 * @param {Record<string, { version: string, part?: string }>} prev
 * @param {Record<string, { version: string, part?: string }>} next
 */
export function diffVariants(prev, next) {
	const changes = [];
	const names = [...new Set([...Object.keys(prev ?? {}), ...Object.keys(next ?? {})])].sort();
	for (const variant of names) {
		const a = prev?.[variant];
		const b = next?.[variant];
		if (a == null && b != null) changes.push({ variant, change: 'added', to: b.version });
		else if (a != null && b == null) changes.push({ variant, change: 'removed', from: a.version });
		else if (a.version !== b.version) changes.push({ variant, change: 'updated', from: a.version, to: b.version });
		else if (a.part != null && b.part != null && a.part !== b.part) changes.push({ variant, change: 'rebuilt', version: b.version });
	}
	return changes;
}

/** 更新ログの中身を整える（読めない部分は捨てる） */
export function normalizeVariantChangelog(raw) {
	const entries = Array.isArray(raw?.entries)
		? raw.entries.filter((e) => e != null && typeof e.date === 'string' && Array.isArray(e.versions) && Array.isArray(e.changes))
		: [];
	const snapshot = raw?.snapshot != null && typeof raw.snapshot === 'object'
		? { versions: Array.isArray(raw.snapshot.versions) ? raw.snapshot.versions : [], variants: variantSummary(raw.snapshot.variants) }
		: null;
	return { snapshot, entries };
}

const sameChanges = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 1 つの版の差分を更新ログに足した中身を返す（元は変えない）。
 * - 同じ版名の項目があれば差し替える（配信のやり直しで重ねない）
 * - 同じ日付・同じ差分の項目があれば、その項目の版名に足す（同じ中身を 2 つのストアの版に配るとき）
 * - 差分が無ければ項目は足さない（snapshot だけ更新する）
 * @param {object} log normalizeVariantChangelog の結果
 * @param {{ version: string, date: string, changes: object[], variants: Record<string, { version: string, part?: string }> }} item
 */
export function addVariantChangelogEntry(log, { version, date, changes, variants }) {
	// 配信のやり直しで同じ版名・同じ差分をもう一度足すときは、並びを変えない
	const existing = log.entries.find((e) => e.versions.includes(version));
	if (existing != null && existing.date === date && sameChanges(existing.changes, changes)) {
		return { snapshot: { versions: [version], variants }, entries: log.entries.map((e) => ({ ...e, versions: [...e.versions] })) };
	}
	const entries = log.entries
		.map((e) => ({ ...e, versions: e.versions.filter((v) => v !== version) }))
		.filter((e) => e.versions.length > 0);
	if (changes.length > 0) {
		const same = entries.find((e) => e.date === date && sameChanges(e.changes, changes));
		if (same != null) same.versions = [...same.versions, version];
		else entries.unshift({ date, versions: [version], changes });
	}
	return { snapshot: { versions: [version], variants }, entries };
}

/** シェルに渡す形（www/changelog-variants.json。新しい順の項目だけ、最大 limit 件） */
export function variantChangelogForShell(log, limit = 200) {
	return normalizeVariantChangelog(log).entries.slice(0, limit);
}
