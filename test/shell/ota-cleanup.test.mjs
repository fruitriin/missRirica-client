// ライブアップデートの片付けの判定（ota-cleanup.js。2026-12-10、Android の delete() が同じ版名の取得を取り消す件）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORPHAN_DOWNLOAD_MS, bundlesToDelete, isOrphanDownload } from '../../src/shell/ota-cleanup.js';

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const iso = (t) => new Date(t).toISOString();

test('今の版・前の版・次の版・同梱以外を消す（これまでどおり）', () => {
	const bundles = [
		{ id: 'builtin', version: '2.0.3', status: 'success' },
		{ id: 'cur', version: 'v2', status: 'success' },
		{ id: 'prev', version: 'v1', status: 'success' },
		{ id: 'old', version: 'v0', status: 'success' },
		{ id: 'bad', version: 'v9', status: 'error' },
	];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: ['builtin', 'cur', 'prev', null, undefined], now: NOW }).sort(), ['bad', 'old']);
});

test('JS が取得の途中（busy）なら何も消さない', () => {
	const bundles = [{ id: 'old', version: 'v0', status: 'success' }];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], now: NOW, busy: true }), []);
});

test('取得中（downloading）の版と、それと同じ版名の版は消さない', () => {
	const bundles = [
		{ id: 'dl', version: 'v3', status: 'downloading', downloaded: iso(NOW - 10 * 60 * 1000) },
		{ id: 'bad', version: 'v3', status: 'error' },
		{ id: 'partial', version: 'v3', status: 'pending' },
		{ id: 'old', version: 'v0', status: 'success' },
	];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], now: NOW }), ['old']);
});

test('JS が取得している版名（list() にまだ出ていない取得）と同じ版名の版は消さない', () => {
	const bundles = [{ id: 'bad', version: 'v3', status: 'error' }, { id: 'old', version: 'v0', status: 'success' }];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], now: NOW, busyVersions: ['v3'] }), ['old']);
});

test('置き去りの取得（downloading のまま 1 日以上）は消してよく、同じ版名も守らない', () => {
	const orphan = { id: 'dl', version: 'v3', status: 'downloading', downloaded: iso(NOW - ORPHAN_DOWNLOAD_MS - 1) };
	assert.equal(isOrphanDownload(orphan, NOW), true);
	assert.deepEqual(bundlesToDelete([orphan, { id: 'bad', version: 'v3', status: 'error' }], { keepIds: [], now: NOW }).sort(), ['bad', 'dl']);
	// 始めた時刻が分からない downloading は置き去りとみなさない
	assert.equal(isOrphanDownload({ id: 'x', version: 'v3', status: 'downloading' }, NOW), false);
	assert.equal(isOrphanDownload({ id: 'x', version: 'v3', status: 'pending', downloaded: iso(0) }, NOW), false);
});
