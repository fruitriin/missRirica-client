// ソースマップの「生成側の位置」を、生成後のテキスト編集に合わせてずらす。
//
// vite が出すマップは scripts/<hash>.js（圧縮済み）→ 元のソース の対応を持つ。
// 実際に配信するファイルは、そこから
//   1. frontend-builder の locale inliner が言語ごとに文字列を埋め込む（<lang>/<hash>.js）
//   2. build-shell.mjs が '/vite/' を '/vite/<flavor>/' に書き換える
// の 2 段の編集を受けるため、圧縮された 1 行の中で列がずれる。
// ここでは編集を「変わらない区間（same）」と「置き換えた区間（edit）」の並び（runs）で表し、
// マップの各セグメントの生成側の位置をその並びで写す。元のソース側（sources・行・列）には触らない。
//
// runs の形: { s, e, t, edit? }[]（s 昇順・重なりなし。旧テキストの [s, e) が新テキストの t から始まる）
//   - same: 旧の位置 o は新の t + (o - s)
//   - edit: 区間の先頭 o === s だけ新の t に写し、内側のセグメントは捨てる

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** mappings 文字列を行ごとのセグメント配列（絶対値）にする */
export function decodeMappings(mappings) {
	const lines = [];
	let srcIdx = 0;
	let srcLine = 0;
	let srcCol = 0;
	let nameIdx = 0;
	for (const lineStr of mappings.split(';')) {
		const segs = [];
		let genCol = 0;
		if (lineStr !== '') {
			for (const segStr of lineStr.split(',')) {
				const values = [];
				let value = 0;
				let shift = 0;
				for (const ch of segStr) {
					const digit = B64_INDEX.get(ch);
					if (digit == null) throw new Error(`mappings に不正な文字: ${ch}`);
					value += (digit & 31) << shift;
					if (digit & 32) {
						shift += 5;
					} else {
						values.push(value & 1 ? -(value >>> 1) : value >>> 1);
						value = 0;
						shift = 0;
					}
				}
				genCol += values[0];
				const seg = [genCol];
				if (values.length >= 4) {
					srcIdx += values[1];
					srcLine += values[2];
					srcCol += values[3];
					seg.push(srcIdx, srcLine, srcCol);
					if (values.length >= 5) {
						nameIdx += values[4];
						seg.push(nameIdx);
					}
				}
				segs.push(seg);
			}
		}
		lines.push(segs);
	}
	return lines;
}

function encodeVlq(value) {
	let v = value < 0 ? (-value << 1) | 1 : value << 1;
	let out = '';
	do {
		let digit = v & 31;
		v >>>= 5;
		if (v > 0) digit |= 32;
		out += B64[digit];
	} while (v > 0);
	return out;
}

/**
 * マップが元のソースへの対応を 1 つでも持つか。
 * rollup（vite 7）は renderChunk のプラグインが map を返さないと、チャンクのマップを sources: []・mappings: '' にする
 * （SOURCEMAP_BROKEN）。そういうマップは Sentry で js_invalid_sourcemap_location になるだけなので、取り出さない
 */
export function hasSourceMappings(map) {
	if (!Array.isArray(map?.sources) || map.sources.length === 0) return false;
	if (typeof map.mappings !== 'string') return false;
	try {
		return decodeMappings(map.mappings).some((segs) => segs.some((seg) => seg.length >= 4));
	} catch {
		// mappings が壊れている（不正な文字）マップも、元のソースへは辿れない
		return false;
	}
}

/** decodeMappings の逆 */
export function encodeMappings(lines) {
	let srcIdx = 0;
	let srcLine = 0;
	let srcCol = 0;
	let nameIdx = 0;
	const out = [];
	for (const segs of lines) {
		let genCol = 0;
		const parts = [];
		for (const seg of segs) {
			let s = encodeVlq(seg[0] - genCol);
			genCol = seg[0];
			if (seg.length >= 4) {
				s += encodeVlq(seg[1] - srcIdx) + encodeVlq(seg[2] - srcLine) + encodeVlq(seg[3] - srcCol);
				srcIdx = seg[1];
				srcLine = seg[2];
				srcCol = seg[3];
				if (seg.length >= 5) {
					s += encodeVlq(seg[4] - nameIdx);
					nameIdx = seg[4];
				}
			}
			parts.push(s);
		}
		out.push(parts.join(','));
	}
	return out.join(';');
}

function lineStarts(text) {
	const starts = [0];
	for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
	return starts;
}

/** starts（昇順）の中で value 以下の最後の添字 */
function floorIndex(sorted, value, key = (x) => x) {
	let lo = 0;
	let hi = sorted.length - 1;
	let ans = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (key(sorted[mid]) <= value) {
			ans = mid;
			lo = mid + 1;
		} else {
			hi = mid - 1;
		}
	}
	return ans;
}

/**
 * runs が「旧テキスト → 新テキスト」を正しく表しているかを確かめる。
 * same の区間は文字列が一致し、全体の長さも合うこと（編集の読み取りを誤ったら、マップを作らずに止める）
 */
export function verifyRuns(runs, oldText, newText) {
	let expectedS = 0;
	for (const run of runs) {
		if (run.s !== expectedS) return `区間が連続していない（${expectedS} の次が ${run.s}）`;
		expectedS = run.e;
		if (!run.edit && oldText.slice(run.s, run.e) !== newText.slice(run.t, run.t + (run.e - run.s))) {
			return `変わらないはずの区間が一致しない（旧 ${run.s}..${run.e}）`;
		}
	}
	if (expectedS !== oldText.length) return `区間が旧テキストの末尾まで届かない（${expectedS} / ${oldText.length}）`;
	return null;
}

/**
 * マップの生成側の位置を runs で写した新しいマップを返す（sources 等はそのまま）
 * @param {object} map ソースマップ（JSON をパースしたもの）
 * @param {string} oldText map が対応している生成テキスト
 * @param {string} newText 編集後のテキスト
 * @param {{s:number,e:number,t:number,edit?:boolean}[]} runs
 */
export function shiftSourceMap(map, oldText, newText, runs) {
	const oldStarts = lineStarts(oldText);
	const newStarts = lineStarts(newText);
	const out = newStarts.map(() => []);
	const lines = decodeMappings(map.mappings);
	for (let line = 0; line < lines.length; line++) {
		const base = oldStarts[line];
		if (base == null) continue;
		for (const seg of lines[line]) {
			const o = base + seg[0];
			const ri = floorIndex(runs, o, (r) => r.s);
			if (ri < 0) continue;
			const run = runs[ri];
			let n;
			if (o >= run.e) continue;
			if (run.edit) {
				if (o !== run.s) continue;
				n = run.t;
			} else {
				n = run.t + (o - run.s);
			}
			const newLine = floorIndex(newStarts, n);
			out[newLine].push([n - newStarts[newLine], ...seg.slice(1)]);
		}
	}
	for (const segs of out) segs.sort((a, b) => a[0] - b[0]);
	return { ...map, mappings: encodeMappings(out) };
}

/**
 * MagicString（magic-string 0.2x〜1.x）の内部の chunk 連結リストから runs を作る。
 * locale inliner の編集（update / remove / appendRight）をそのまま読む
 */
export function runsFromMagicString(ms) {
	const runs = [];
	let t = ms.intro.length;
	for (let c = ms.firstChunk; c != null; c = c.next) {
		t += c.intro.length;
		if (c.edited) {
			runs.push({ s: c.start, e: c.end, t, edit: true });
			t += c.content.length;
		} else {
			runs.push({ s: c.start, e: c.end, t });
			t += c.end - c.start;
		}
		t += c.outro.length;
	}
	return runs;
}

/**
 * text.replaceAll(needle, needle + insert) と同じ編集を runs で表す
 * （build-shell.mjs の '/vite/' → '/vite/<flavor>/' 書き換え用。needle の直後に insert を挿入するのと同じ）
 */
export function runsForInsertAfter(text, needle, insert) {
	const runs = [];
	let s = 0;
	let t = 0;
	for (let p = text.indexOf(needle); p !== -1; p = text.indexOf(needle, p + needle.length)) {
		const cut = p + needle.length;
		runs.push({ s, e: cut, t });
		t += cut - s + insert.length;
		s = cut;
	}
	runs.push({ s, e: text.length, t });
	return runs;
}
