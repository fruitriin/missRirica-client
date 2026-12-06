// プラグイン 9.x の updaterEvent から取得の進み具合を読む（Plan 0019）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadPercentOf } from '../../src/shell/updater-event.js';

test('type が download なら data.percent を返す', () => {
	assert.equal(downloadPercentOf({ type: 'download', data: { percent: 42, bundle: {} } }), 42);
	assert.equal(downloadPercentOf({ type: 'download', data: { percent: 0 } }), 0);
	assert.equal(downloadPercentOf({ type: 'download', data: { percent: 100 } }), 100);
});

test('範囲の外は 0〜100 に収める', () => {
	assert.equal(downloadPercentOf({ type: 'download', data: { percent: 140 } }), 100);
	assert.equal(downloadPercentOf({ type: 'download', data: { percent: -5 } }), 0);
});

test('ほかの種類・旧形式（8.x の { percent }）・壊れた入力は null', () => {
	assert.equal(downloadPercentOf({ type: 'downloadComplete', data: { bundle: {} } }), null);
	assert.equal(downloadPercentOf({ type: 'appReady', data: {} }), null);
	assert.equal(downloadPercentOf({ percent: 50 }), null);
	assert.equal(downloadPercentOf({ type: 'download', data: {} }), null);
	assert.equal(downloadPercentOf({ type: 'download' }), null);
	assert.equal(downloadPercentOf(null), null);
	assert.equal(downloadPercentOf('download'), null);
});
