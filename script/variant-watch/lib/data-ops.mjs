// variant-watch が script/ に足すデータ（判定の規則・flavors.json・除外の一覧・規則の確かめの例）を、
// 「テキストの差分」ではなく「データの追加」として記録し、いまの 2.0 の上で当て直す（Plan 0010 項目 6。JSON の行の衝突で止まらないように）。
//
// 操作（op）の形:
//   { file: 'script/variant-rules.json', path: ['rules'], value: {...}, key: 'variant' }     … 配列に足す（key の値が同じ要素があれば足さない）
//   { file: 'script/variant-rules.json', path: ['labels'], name: 'buiso', value: 'buicha.social' } … オブジェクトに鍵を足す（あれば変えない）
//   { ...上のどちらか, remove: true } … 足したものを外す（中身がまったく同じ要素・鍵だけを外す。配信の段で見送った variant の分を 2.0 から外すときに使う）
//   { file: 'script/flavors.json', path: ['flavors'], key: 'flavor', update: { id: 'azkey', field: 'base', from: '…azk.1', to: '…azk.2' } }
//       … 配列の要素（key の値が id のもの）の 1 つの値を from から to に替える。いまの値が from のときだけ替える（to なら何もしない）。
//         配信の段で見送っても戻さない（revertOpsFor の対象にしない。fork の base-<flavor> はもう新しいタグなので、次の run もそのタグから作る）
// 書き方は既存のファイルに合わせる（配列の要素は 1 行の `{ "k": "v", … }`、インデントはタブ）。
// テキストに差し込めないとき（形が想定と違う）は、JSON.stringify で書き直す
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

/** 平らなオブジェクトを 1 行で書く（flavors.json・variant-rules.json の書き方） */
export function oneLine(value) {
	if (value == null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
	return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
}

/** 文字列・エスケープを飛ばしながら、open の位置の括弧に対応する閉じ括弧の位置を返す */
function matchingClose(text, open) {
	let depth = 0;
	let inString = false;
	for (let i = open; i < text.length; i++) {
		const ch = text[i];
		if (inString) {
			if (ch === '\\') i++;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === '[' || ch === '{') depth++;
		else if (ch === ']' || ch === '}') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** 最上位のオブジェクトの key の値（配列かオブジェクト）の開き括弧の位置。見つからなければ -1 */
function topLevelValueStart(text, key) {
	let depth = 0;
	let inString = false;
	let stringStart = -1;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (inString) {
			if (ch === '\\') { i++; continue; }
			if (ch === '"') {
				inString = false;
				if (depth === 1 && text.slice(stringStart + 1, i) === key) {
					const rest = /^\s*:\s*/.exec(text.slice(i + 1));
					if (rest != null) {
						const at = i + 1 + rest[0].length;
						if (text[at] === '[' || text[at] === '{') return at;
					}
				}
			}
			continue;
		}
		if (ch === '"') { inString = true; stringStart = i; }
		else if (ch === '[' || ch === '{') depth++;
		else if (ch === ']' || ch === '}') depth--;
	}
	return -1;
}

/** 括弧の中の最後の要素の行のインデント（無ければ括弧の行のインデント＋タブ） */
function childIndent(text, open, close) {
	const inner = text.slice(open + 1, close);
	const lines = inner.split('\n').filter((l) => l.trim() !== '');
	const lineStart = text.lastIndexOf('\n', open) + 1;
	const parentIndent = /^\s*/.exec(text.slice(lineStart, open))[0];
	if (lines.length === 0) return { child: `${parentIndent}\t`, parent: parentIndent };
	return { child: /^\s*/.exec(lines.at(-1))[0], parent: parentIndent };
}

/** 括弧の閉じる直前に 1 要素ぶんのテキストを差し込む */
function insertBeforeClose(text, open, close, entryText) {
	const before = text.slice(0, close);
	const lastNonSpace = before.trimEnd();
	const empty = lastNonSpace.length - 1 === open;
	const { child, parent } = childIndent(text, open, close);
	if (empty) return `${text.slice(0, open + 1)}\n${child}${entryText}\n${parent}${text.slice(close)}`;
	return `${lastNonSpace},\n${child}${entryText}${text.slice(lastNonSpace.length)}`;
}

/**
 * 1 つの op をテキストに当てる。すでに当たっていれば同じテキストを返す（何度当ててもよい）
 * @returns {{ text: string, changed: boolean }}
 */
export function applyOpToText(text, op) {
	if (op.update != null) return updateOpInText(text, op);
	if (op.remove === true) return removeOpFromText(text, op);
	const data = JSON.parse(text);
	const [top, ...restPath] = op.path;
	if (restPath.length > 0) throw new Error(`入れ子の path は扱わない: ${op.path.join('.')}`);
	const container = data[top];
	let expected;
	let entryText;
	if (op.name != null) {
		if (container == null || typeof container !== 'object' || Array.isArray(container)) throw new Error(`${op.file} の ${top} がオブジェクトでない`);
		if (Object.hasOwn(container, op.name)) return { text, changed: false };
		expected = { ...data, [top]: { ...container, [op.name]: op.value } };
		entryText = `${JSON.stringify(op.name)}: ${typeof op.value === 'object' && op.value != null ? oneLine(op.value) : JSON.stringify(op.value)}`;
	} else {
		if (!Array.isArray(container)) throw new Error(`${op.file} の ${top} が配列でない`);
		const key = op.key;
		if (key != null && container.some((e) => e?.[key] === op.value?.[key])) return { text, changed: false };
		if (key == null && container.some((e) => JSON.stringify(e) === JSON.stringify(op.value))) return { text, changed: false };
		expected = { ...data, [top]: [...container, op.value] };
		entryText = oneLine(op.value);
	}
	const open = topLevelValueStart(text, top);
	const close = open >= 0 ? matchingClose(text, open) : -1;
	if (open >= 0 && close > open) {
		const next = insertBeforeClose(text, open, close, entryText);
		try {
			if (JSON.stringify(JSON.parse(next)) === JSON.stringify(expected)) return { text: next, changed: true };
		} catch { /* 下で書き直す */ }
	}
	return { text: `${JSON.stringify(expected, null, '\t')}\n`, changed: true };
}

/**
 * 括弧の中から、matchLine に当たる 1 行の要素を外す（外した要素が最後なら、前の要素の行末のカンマも外す）。
 * 当たる行が無い（要素が複数行に分かれている・1 行に複数ある）ときは null
 */
function removeLines(text, open, close, matchLine) {
	const lines = text.slice(open + 1, close).split('\n');
	const hits = new Set(lines.flatMap((l, i) => {
		const t = l.trim().replace(/,$/, '');
		return t !== '' && matchLine(t) ? [i] : [];
	}));
	if (hits.size === 0) return null;
	const out = lines.filter((_, i) => !hits.has(i));
	if (out.every((l) => l.trim() === '')) return `${text.slice(0, open + 1)}${text.slice(close)}`;
	const last = out.findLastIndex((l) => l.trim() !== '');
	out[last] = out[last].replace(/,(\s*)$/, '$1');
	return `${text.slice(0, open + 1)}${out.join('\n')}${text.slice(close)}`;
}

/**
 * 足したもの（op）を外す。中身がまったく同じ要素・鍵だけを外し、無い・中身が変わっていれば同じテキストを返す（何度当ててもよい）
 * @returns {{ text: string, changed: boolean }}
 */
function removeOpFromText(text, op) {
	const data = JSON.parse(text);
	const [top, ...restPath] = op.path;
	if (restPath.length > 0) throw new Error(`入れ子の path は扱わない: ${op.path.join('.')}`);
	const container = data[top];
	let expected;
	let matchLine;
	if (op.name != null) {
		if (container == null || typeof container !== 'object' || Array.isArray(container)) throw new Error(`${op.file} の ${top} がオブジェクトでない`);
		if (!Object.hasOwn(container, op.name) || !isDeepStrictEqual(container[op.name], op.value)) return { text, changed: false };
		const rest = Object.fromEntries(Object.entries(container).filter(([k]) => k !== op.name));
		expected = { ...data, [top]: rest };
		matchLine = (line) => {
			try {
				const o = JSON.parse(`{${line}}`);
				return Object.keys(o).length === 1 && Object.hasOwn(o, op.name) && isDeepStrictEqual(o[op.name], op.value);
			} catch {
				return false;
			}
		};
	} else {
		if (!Array.isArray(container)) throw new Error(`${op.file} の ${top} が配列でない`);
		const kept = container.filter((e) => !isDeepStrictEqual(e, op.value));
		if (kept.length === container.length) return { text, changed: false };
		expected = { ...data, [top]: kept };
		matchLine = (line) => {
			try {
				return isDeepStrictEqual(JSON.parse(line), op.value);
			} catch {
				return false;
			}
		};
	}
	const open = topLevelValueStart(text, top);
	const close = open >= 0 ? matchingClose(text, open) : -1;
	if (open >= 0 && close > open) {
		const next = removeLines(text, open, close, matchLine);
		try {
			if (next != null && isDeepStrictEqual(JSON.parse(next), expected)) return { text: next, changed: true };
		} catch { /* 下で書き直す */ }
	}
	return { text: `${JSON.stringify(expected, null, '\t')}\n`, changed: true };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 配列の top の要素ごとの [開き括弧, 閉じ括弧] の位置（要素がオブジェクトのものだけ） */
function objectElementSpans(text, open, close) {
	const spans = [];
	let inString = false;
	for (let i = open + 1; i < close; i++) {
		const ch = text[i];
		if (inString) {
			if (ch === '\\') i++;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === '{' || ch === '[') {
			const end = matchingClose(text, i);
			if (end < 0) return spans;
			if (ch === '{') spans.push([i, end]);
			i = end;
		}
	}
	return spans;
}

/**
 * update の op を当てる（配列の要素の 1 つの値を替える）。いまの値が from でなければ何もしない（別の手で替えられていたら上書きしない）
 * @returns {{ text: string, changed: boolean }}
 */
function updateOpInText(text, op) {
	const { id, field, from, to } = op.update;
	if (op.remove === true) throw new Error('update の op は外さない（revertOpsFor の対象にしない）');
	const data = JSON.parse(text);
	const [top, ...restPath] = op.path;
	if (restPath.length > 0) throw new Error(`入れ子の path は扱わない: ${op.path.join('.')}`);
	const container = data[top];
	if (!Array.isArray(container)) throw new Error(`${op.file} の ${top} が配列でない`);
	const index = container.findIndex((e) => e?.[op.key] === id);
	if (index < 0 || !isDeepStrictEqual(container[index][field], from)) return { text, changed: false };
	const expected = { ...data, [top]: container.map((e, i) => (i === index ? { ...e, [field]: to } : e)) };
	const open = topLevelValueStart(text, top);
	const close = open >= 0 ? matchingClose(text, open) : -1;
	const span = open >= 0 && close > open ? objectElementSpans(text, open, close)[index] : null;
	if (span != null) {
		const element = text.slice(span[0], span[1] + 1);
		const re = new RegExp(`(${escapeRe(JSON.stringify(field))}\\s*:\\s*)${escapeRe(JSON.stringify(from))}`);
		if (re.test(element)) {
			const next = `${text.slice(0, span[0])}${element.replace(re, (_, k) => `${k}${JSON.stringify(to)}`)}${text.slice(span[1] + 1)}`;
			try {
				if (isDeepStrictEqual(JSON.parse(next), expected)) return { text: next, changed: true };
			} catch { /* 下で書き直す */ }
		}
	}
	return { text: `${JSON.stringify(expected, null, '\t')}\n`, changed: true };
}

/** 配信の段で見送った variant の分として 2.0 から外すデータのファイル（判定の規則・flavors.json・規則の確かめの例） */
const VARIANT_DATA_FILES = new Set(['script/variant-rules.json', 'script/flavors.json', 'test/variant-watch/rule-cases.json']);

/**
 * この実行が足したデータ（state.ops）のうち、flavors の variant のものを外す op にする（純関数）。
 * 確認の段で通した記録（reviewed-bases.json。commit を読んだ判断は配らなくても変わらない）と除外の一覧（ignore.json。variant に関わらない）は外さない
 * @param {object[]} ops
 * @param {string[]} flavors
 */
export function revertOpsFor(ops, flavors) {
	const names = new Set(flavors);
	const mine = (o) => names.has(o.name) || names.has(o.value?.variant) || names.has(o.value?.flavor) || names.has(o.value?.expect);
	// base のタグの書き換え（update）は外さない: 作り直し（A）の variant で、fork の base-<flavor> はもう新しいタグを指す（2027-01-01 コードレビュー M1）
	return (ops ?? []).filter((o) => o.remove !== true && o.update == null && VARIANT_DATA_FILES.has(o.file) && mine(o)).map((o) => ({ ...o, remove: true })).reverse();
}

/**
 * op の一覧を root の下のファイルに当てる。変えたファイルの相対パスを返す
 * @param {string} root リポジトリ（worktree）のルート
 * @param {object[]} ops
 */
export function applyOps(root, ops) {
	const changed = new Set();
	for (const op of ops) {
		const path = join(root, op.file);
		if (!existsSync(path)) throw new Error(`${op.file} が無い`);
		const before = readFileSync(path, 'utf-8');
		const { text, changed: did } = applyOpToText(before, op);
		if (did) {
			writeFileSync(path, text);
			changed.add(op.file);
		}
	}
	return [...changed];
}

/** 新しい fork の variant を足すときの op の一覧（判定の規則・名前・flavors.json・規則の確かめの例） */
export function opsForNewFork({ flavor, base, versionRule, repositoryRule, label, note, exampleVersion, exampleRepositoryUrl, baseNote = null }) {
	const ops = [];
	const today = new Date().toISOString().slice(0, 10);
	const autoNote = note ?? `variant-watch が ${today} に自動で足した（例: ${exampleVersion}${exampleRepositoryUrl != null ? `、${exampleRepositoryUrl}` : ''}）`;
	if (versionRule != null) ops.push({ file: 'script/variant-rules.json', path: ['rules'], key: 'variant', value: { match: versionRule, variant: flavor, note: autoNote } });
	if (repositoryRule != null) {
		ops.push({
			file: 'script/variant-rules.json',
			path: ['repositoryRules'],
			key: 'variant',
			value: { repository: repositoryRule.repository, ...(repositoryRule.version != null ? { version: repositoryRule.version } : {}), variant: flavor, note: autoNote },
		});
	}
	if (label != null) ops.push({ file: 'script/variant-rules.json', path: ['labels'], name: flavor, value: label });
	ops.push({ file: 'script/flavors.json', path: ['flavors'], key: 'flavor', value: { flavor, base, ...(baseNote != null ? { notes: baseNote } : {}) } });
	ops.push({
		file: 'test/variant-watch/rule-cases.json',
		path: ['cases'],
		key: 'version',
		value: { version: exampleVersion, ...(exampleRepositoryUrl != null ? { repositoryUrl: exampleRepositoryUrl } : {}), expect: flavor },
	});
	return ops;
}

/** base がタグの variant で、base を新しい版のタグに替えるときの op（flavors.json） */
export function opForBaseChange({ flavor, from, to }) {
	return { file: 'script/flavors.json', path: ['flavors'], key: 'flavor', update: { id: flavor, field: 'base', from, to } };
}

/** 本家の新しいタグの variant を足すときの op */
export function opsForUpstreamTag(tag) {
	return [{ file: 'script/flavors.json', path: ['flavors'], key: 'flavor', value: { flavor: tag, base: tag } }];
}

/** 除外の一覧に足す op */
export function opForIgnore(entry) {
	const date = new Date().toISOString().slice(0, 10);
	return { file: 'script/variant-watch/ignore.json', path: ['entries'], key: entry.host != null ? 'host' : 'repository', value: { ...entry, date } };
}

/**
 * 確認の段（review）で通した fork の commit を script/variant-watch/reviewed-bases.json に足す op。
 * 同じ commit が既にあれば足さない（key: commit）。reason には何を読んで、なぜ問題ないと判断したかを書く
 */
export function opForReviewed({ flavor, commit, reason, date = new Date().toISOString().slice(0, 10) }) {
	if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error(`commit は 40 桁で書く: ${String(commit).slice(0, 50)}`);
	return { file: 'script/variant-watch/reviewed-bases.json', path: ['entries'], key: 'commit', value: { flavor, commit, date, reason } };
}
