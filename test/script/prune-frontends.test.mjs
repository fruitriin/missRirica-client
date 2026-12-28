// 手元の frontends/ を減らすときの残す・外すの決め方（Plan 0028 項目 6）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPrune } from '../../script/lib/prune-frontends-plan.mjs';

const DAY = 86_400_000;
const now = 100 * DAY;

test('同梱・--keep・直近・素材のキャッシュを残し、ほかの variant を外す', () => {
	const entries = [
		{ name: '2026.11.1', isVariant: true, mtimeMs: 0 },
		{ name: 'io', isVariant: true, mtimeMs: 0 },
		{ name: 'azkey', isVariant: true, mtimeMs: now - 3 * DAY },
		{ name: 'juice', isVariant: true, mtimeMs: 0, bytes: 5 },
		{ name: 'cluckey', isVariant: true, mtimeMs: 0 },
		{ name: 'client-assets', isVariant: false, mtimeMs: 0 },
		{ name: '_variant-client-assets', isVariant: false, mtimeMs: 0 },
		{ name: '.DS_Store', isVariant: false, mtimeMs: 0 },
	];
	const got = planPrune({ entries, bundled: ['2026.11.1', 'io'], keep: ['cluckey'], recentDays: 14, now });
	assert.deepEqual(got.prune, [{ name: 'juice', bytes: 5 }]);
	assert.deepEqual(got.keep.map((k) => k.name), ['_variant-client-assets', '2026.11.1', 'azkey', 'client-assets', 'cluckey', 'io']);
	assert.match(got.keep.find((k) => k.name === 'azkey').reason, /直近 14 日/);
});
