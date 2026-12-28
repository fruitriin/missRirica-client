// Sentry の Debug ID の入れ方（Plan 0028 項目 4。script/lib/debug-ids.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { debugIdFor, debugIdSnippet, existingDebugId, injectDebugId } from '../../script/lib/debug-ids.mjs';

const js = 'import"/vite/ja-JP/a.js";console.log(1);export{x as y};';
const map = JSON.stringify({ version: 3, sources: ['a.ts'], names: [], mappings: 'AAAA' });

test('debugIdFor: 中身から決まり、UUID v4 の形', () => {
	const id = debugIdFor(js, map);
	assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.equal(debugIdFor(js, map), id);
	assert.notEqual(debugIdFor(`${js} `, map), id);
});

test('injectDebugId: 末尾に snippet とコメントを足し、既存の行・列とマップの mappings を変えない', () => {
	const got = injectDebugId(js, map);
	assert.equal(got.changed, true);
	assert.ok(got.js.startsWith(js), '先頭は元のまま');
	assert.ok(got.js.includes(debugIdSnippet(got.id)));
	assert.ok(got.js.endsWith(`//# debugId=${got.id}\n`));
	assert.equal(existingDebugId(got.js), got.id);
	const m = JSON.parse(got.map);
	assert.equal(m.mappings, 'AAAA');
	assert.equal(m.debug_id, got.id);
	assert.equal(m.debugId, got.id);
	// snippet は /vite/ を含まない（build-shell の /vite/<flavor>/ の書き換えに当たらない）
	assert.equal(debugIdSnippet(got.id).includes('/vite/'), false);
});

test('injectDebugId: 何度入れても同じ結果（入っていれば変えない）', () => {
	const once = injectDebugId(js, map);
	const twice = injectDebugId(once.js, once.map);
	assert.equal(twice.changed, false);
	assert.equal(twice.js, once.js);
	assert.equal(twice.id, once.id);
	// マップだけ ID が無い（取り違え）ときはマップをそろえる
	const fixed = injectDebugId(once.js, map);
	assert.equal(fixed.changed, true);
	assert.equal(fixed.js, once.js);
	assert.equal(JSON.parse(fixed.map).debug_id, once.id);
});

test('injectDebugId: sentry CLI が「入っている」と判断する形（snippet の代入とコメントの ID が同じ）', () => {
	const { js: out, id } = injectDebugId(js, map);
	// sentry CLI 0.51（chunk の injectDebugId）が既存の ID を探す正規表現と同じもの
	const F = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{32}';
	const M = '(?:_sentryDebugIds|_debugIds)';
	const ce = new RegExp(`(?:(?<![$\\w])${M}|\\[\\s*["'\`]${M}["'\`]\\s*\\])(?:\\s*=\\s*\\{\\s*\\}\\s*\\)\\s*\\)|\\s*(?:\\|\\||\\?\\?)=\\s*\\{\\s*\\}\\s*\\))?\\s*\\[\\s*[$\\w]+\\s*\\]\\s*=\\s*(["'\`])(${F})\\1`, 'g');
	assert.ok([...out.matchAll(ce)].some((m) => m[2] === id));
});

test('injectDebugId: コメントだけあって snippet の無い JS は止める', () => {
	assert.throws(() => injectDebugId(`${js}\n//# debugId=${debugIdFor(js, map)}\n`, map), /snippet/);
});

test('debugIdFor: /vite/ を含む JS は variant の名前を混ぜる（build-shell の書き換えで中身が variant ごとに変わるため）', () => {
	assert.notEqual(debugIdFor(js, map, 'io'), debugIdFor(js, map, 'nala'));
	assert.equal(debugIdFor(js, map, 'io'), debugIdFor(js, map, 'io'));
	const plain = 'console.log(1);';
	assert.equal(debugIdFor(plain, map, 'io'), debugIdFor(plain, map, 'nala'), '/vite/ を含まない JS は variant をまたいで同じ ID（同じファイルを共有できる）');
	assert.equal(injectDebugId(js, map, { flavor: 'io' }).id, debugIdFor(js, map, 'io'));
});
