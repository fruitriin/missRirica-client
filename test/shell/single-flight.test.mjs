// 非同期の処理を同時に 1 本だけ走らせる包み（src/shell/single-flight.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { singleFlight } from '../../src/shell/single-flight.js';

test('実行中に呼ばれたら同じ Promise を返し、二重に走らせない（MISSRIRICA-4E: 共有のアクションシートの二重表示）', async () => {
	let runs = 0;
	let release;
	const route = singleFlight(async () => {
		runs += 1;
		await new Promise((resolve) => { release = resolve; });
		return true;
	});
	const a = route(); // appUrlOpen
	const b = route(); // resume
	assert.equal(a, b);
	assert.equal(runs, 1);
	release();
	assert.equal(await a, true);
	// 終わったあとは走らせ直す
	const c = route();
	assert.notEqual(c, a);
	assert.equal(runs, 2);
	release();
	await c;
});

test('失敗しても次の呼び出しで走らせ直す（同期の throw も Promise の失敗にする）', async () => {
	let runs = 0;
	const sync = singleFlight(() => {
		runs += 1;
		throw new Error('boom');
	});
	await assert.rejects(sync(), /boom/);
	await assert.rejects(sync(), /boom/);
	assert.equal(runs, 2);
	const async_ = singleFlight(async () => { throw new Error('later'); });
	await assert.rejects(async_(), /later/);
	await assert.rejects(async_(), /later/);
});
