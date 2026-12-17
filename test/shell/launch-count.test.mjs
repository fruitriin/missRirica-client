import assert from 'node:assert/strict';
import test from 'node:test';
import { REPORT_HINT_INTERVAL, countLaunch } from '../../src/shell/launch-count.js';

test('起動のたびに 1 回数え、20 回目に案内を出す', () => {
	let stored = null;
	const shown = [];
	for (let i = 1; i <= REPORT_HINT_INTERVAL * 2; i++) {
		const r = countLaunch(stored, false);
		assert.equal(r.increment, true);
		assert.equal(r.count, i);
		if (r.show) shown.push(i);
		stored = String(r.count);
	}
	assert.deepEqual(shown, [20, 40]);
});

test('同じ起動の中の読み直し（サーバー・アカウントの切り替え）では数えない', () => {
	const first = countLaunch('19', false);
	assert.deepEqual(first, { count: 20, increment: true, show: true });
	const again = countLaunch(String(first.count), true);
	assert.deepEqual(again, { count: 20, increment: false, show: false });
});

test('壊れた値は 0 から数え直す', () => {
	assert.equal(countLaunch('abc', false).count, 1);
	assert.equal(countLaunch('-3', false).count, 1);
	assert.equal(countLaunch(undefined, false).count, 1);
});
