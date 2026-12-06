// IndexedDB の接続切れからの立ち直り（src/shell/idb-lost.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDB_LOST_RELOAD_KEY, IDB_LOST_RELOAD_WINDOW_MS, decideIdbLost, isIdbConnectionLost, readLastIdbReload } from '../../src/shell/idb-lost.js';

const MESSAGE = 'Connection to Indexed Database server lost. Refresh the page to try again';

test('WebKit の IndexedDB の接続切れを見分ける（DOMException・Error・文字列）', () => {
	// WebKit は name: UnknownError の DOMException で reject する
	assert.equal(isIdbConnectionLost(new globalThis.DOMException(MESSAGE, 'UnknownError')), true);
	assert.equal(isIdbConnectionLost(new Error(MESSAGE)), true);
	// Sentry のイベントの値（MISSRIRICA-2T の題名の形）
	assert.equal(isIdbConnectionLost(`UnknownError: ${MESSAGE}`), true);
	assert.equal(isIdbConnectionLost(new globalThis.DOMException('The transaction was aborted', 'AbortError')), false);
	assert.equal(isIdbConnectionLost(new TypeError('Failed to fetch')), false);
	assert.equal(isIdbConnectionLost(null), false);
	assert.equal(isIdbConnectionLost(undefined), false);
	assert.equal(isIdbConnectionLost(42), false);
});

test('初めて出たときは読み直す', () => {
	assert.equal(decideIdbLost({ now: 10_000_000, lastReloadAt: null, pageStartedAt: 9_000_000 }), 'reload');
});

test('同じページで読み直しを決めたあとのエラーも「読み直す」のまま（Sentry に送らない）', () => {
	assert.equal(decideIdbLost({ now: 10_000_500, lastReloadAt: 10_000_000, pageStartedAt: 9_000_000 }), 'reload');
});

test('読み直したあとのページですぐまた出たら、あきらめる（ループさせない）', () => {
	const reloadedAt = 10_000_000;
	assert.equal(decideIdbLost({ now: reloadedAt + 3_000, lastReloadAt: reloadedAt, pageStartedAt: reloadedAt + 200 }), 'give-up');
	assert.equal(decideIdbLost({ now: reloadedAt + IDB_LOST_RELOAD_WINDOW_MS - 1, lastReloadAt: reloadedAt, pageStartedAt: reloadedAt + 200 }), 'give-up');
});

test('読み直してから時間がたってまた出たら（また長く裏に回っていた）、もう一度読み直す', () => {
	const reloadedAt = 10_000_000;
	assert.equal(decideIdbLost({ now: reloadedAt + IDB_LOST_RELOAD_WINDOW_MS, lastReloadAt: reloadedAt, pageStartedAt: reloadedAt + 200 }), 'reload');
});

test('sessionStorage の記録を読む（無い・壊れている値は null）', () => {
	const storage = (value) => ({ getItem: (key) => (key === IDB_LOST_RELOAD_KEY ? value : null) });
	assert.equal(readLastIdbReload(storage('1765000000000')), 1765000000000);
	assert.equal(readLastIdbReload(storage(null)), null);
	assert.equal(readLastIdbReload(storage('abc')), null);
	assert.equal(readLastIdbReload({ getItem() { throw new Error('denied'); } }), null);
	assert.equal(readLastIdbReload(undefined), null);
});

test('「in-progress transaction」の UnknownError（MISSRIRICA-3S・2B）も読み直しの対象', () => {
	const text = 'Attempt to get a record from database without an in-progress transaction';
	assert.equal(isIdbConnectionLost(new globalThis.DOMException(text, 'UnknownError')), true);
	assert.equal(isIdbConnectionLost(`UnknownError: ${text}`), true);
	assert.equal(isIdbConnectionLost(new globalThis.DOMException('Failed to read large IndexedDB value', 'UnknownError')), false);
});
