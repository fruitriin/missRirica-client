// OTA の版名の読み方・並び・見せ方・案内の決め方（src/shell/ota-version.js。Plan 0024）を確かめる。実行: npm test
// 版名の例は更新サーバーのテスト（updater/test/release.test.ts）と同じものを通し、両方の規則を揃える
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	compareOtaVersions,
	decideUpdateNotice,
	formatOtaVersion,
	isOtaVersion,
	isNewShellRevision,
	isShellChange,
	nextShellNoticeMark,
	parseOtaVersion,
	parseShellNoticeMark,
	shellChangelogKey,
	shellDisplayVersion,
	shellRevOf,
} from '../../src/shell/ota-version.js';

test('版名を読む（同梱・古い形・新しい形）', () => {
	assert.deepEqual(parseOtaVersion('2.0.6'), { native: '2.0.6', form: 'store' });
	assert.deepEqual(parseOtaVersion('2.0.1+ota.20261204.1'), { native: '2.0.1', form: 'date', date: '20261204', seq: 1 });
	assert.deepEqual(parseOtaVersion('2.0.6+ota.3.2'), { native: '2.0.6', form: 'rev', n: 3, m: 2 });
	assert.deepEqual(parseOtaVersion('2.0.6+ota.0.1'), { native: '2.0.6', form: 'rev', n: 0, m: 1 });
	assert.deepEqual(parseOtaVersion('2.0.6+ota.12.0'), { native: '2.0.6', form: 'rev', n: 12, m: 0 });
	for (const v of ['2.0.1-ota.1', '2.0.1+ota.2026124.1', '2.0+ota.20261204.1', '../x', '2.0.6+ota.01.0', '2.0.6+ota.1', '2.0.6+ota.1.2.3', '2.0.6+ota.1234567.0', '2.0.6+ota.-1.0', null, 3]) {
		assert.equal(parseOtaVersion(v), null, String(v));
	}
	assert.equal(isOtaVersion('2.0.6+ota.1.0'), true);
	assert.equal(isOtaVersion('2.0.6'), false);
	assert.equal(formatOtaVersion('2.0.6', 3, 2), '2.0.6+ota.3.2');
});

test('並び: 同梱 < 古い形 < 新しい形。新しい形は (n, m) の数値で比べる', () => {
	const sorted = ['2.0.5+ota.3.0', '2.0.5+ota.20261217.3', '2.0.5+ota.10.0', '2.0.5+ota.3.10', '2.0.5', '2.0.5+ota.20261216.5', '2.0.5+ota.3.2', '2.0.5+ota.0.1']
		.sort(compareOtaVersions);
	assert.deepEqual(sorted, ['2.0.5', '2.0.5+ota.20261216.5', '2.0.5+ota.20261217.3', '2.0.5+ota.0.1', '2.0.5+ota.3.0', '2.0.5+ota.3.2', '2.0.5+ota.3.10', '2.0.5+ota.10.0']);
});

test('見せ方: n だけを見せ、n = 0 と同梱はストアの版だけ', () => {
	assert.equal(shellDisplayVersion('2.0.6+ota.3.2'), '2.0.6（更新 3）');
	assert.equal(shellDisplayVersion('2.0.6+ota.0.4'), '2.0.6');
	assert.equal(shellDisplayVersion('2.0.6'), '2.0.6');
	assert.equal(shellDisplayVersion('2.0.5+ota.20261217.3'), '2.0.5+ota.20261217.3');
	assert.equal(shellDisplayVersion(null), '?');
	assert.equal(shellRevOf('2.0.6+ota.3.2'), 3);
	assert.equal(shellRevOf('2.0.6'), 0);
	assert.equal(shellRevOf('2.0.5+ota.20261217.3'), null);
	assert.equal(shellChangelogKey('2.0.6+ota.3.2'), '2.0.6+ota.3');
	assert.equal(shellChangelogKey('2.0.6+ota.0.2'), '2.0.6');
	assert.equal(shellChangelogKey('2.0.5+ota.20261217.3'), '2.0.5+ota.20261217.3');
});

test('案内の決め方（Plan 0024 項目 3 の表）', () => {
	// 覚えていない・古い形・ストアの版が違う → アプリを更新しました（n > 0 のとき）
	assert.equal(decideUpdateNotice(null, '2.0.6+ota.1.0'), 'shell');
	assert.equal(decideUpdateNotice('2.0.5+ota.20261217.3', '2.0.5+ota.1.0'), 'shell');
	assert.equal(decideUpdateNotice('2.0.5+ota.4.1', '2.0.6+ota.1.0'), 'shell');
	// n が同じで m だけが変わった → 案内しない（フォーク・バージョンだけ）
	assert.equal(decideUpdateNotice('2.0.6+ota.1.0', '2.0.6+ota.1.3'), 'variants');
	// n が違う → アプリを更新しました
	assert.equal(decideUpdateNotice('2.0.6+ota.1.3', '2.0.6+ota.2.0'), 'shell');
	// 同梱（ストアの版）→ ota.0.<m> は同梱と同じシェル
	assert.equal(decideUpdateNotice('2.0.6', '2.0.6+ota.0.1'), 'variants');
	assert.equal(decideUpdateNotice(null, '2.0.6+ota.0.2'), 'variants');
	assert.equal(decideUpdateNotice('2.0.6', '2.0.6+ota.1.0'), 'shell');
	// 古い形は今までどおり版名が変われば案内する
	assert.equal(decideUpdateNotice('2.0.5+ota.20261216.5', '2.0.5+ota.20261217.3'), 'shell');
	// 同じ版・同梱で起動 → 何もしない
	assert.equal(decideUpdateNotice('2.0.6+ota.1.3', '2.0.6+ota.1.3'), 'none');
	assert.equal(decideUpdateNotice('2.0.5+ota.4.1', '2.0.6'), 'none');
});

test('取得した版の切り替えの案内: n が同じなら出さない', () => {
	assert.equal(isShellChange('2.0.6+ota.1.0', '2.0.6+ota.1.1'), false);
	assert.equal(isShellChange('2.0.6', '2.0.6+ota.0.1'), false);
	assert.equal(isShellChange('2.0.6', '2.0.6+ota.1.0'), true);
	assert.equal(isShellChange('2.0.6+ota.1.1', '2.0.6+ota.2.0'), true);
	assert.equal(isShellChange('2.0.5+ota.20261217.3', '2.0.5+ota.1.0'), true);
	assert.equal(isShellChange('2.0.5+ota.20261216.3', '2.0.5+ota.20261217.3'), true);
	assert.equal(isShellChange(null, '2.0.6+ota.1.1'), true);
});

test('案内した最大の n の印: 同じストアの版で n が印より大きいときだけ案内する（レビュー L3・L4）', () => {
	assert.equal(isNewShellRevision(null, '2.0.6+ota.1.0'), true);
	assert.equal(isNewShellRevision(null, '2.0.6+ota.0.3'), false);
	assert.equal(isNewShellRevision(null, '2.0.6'), false);
	assert.equal(isNewShellRevision({ native: '2.0.6', n: 3 }, '2.0.5+ota.20261217.3'), true);
	let mark = nextShellNoticeMark(null, '2.0.6+ota.3.0');
	assert.deepEqual(mark, { native: '2.0.6', n: 3 });
	// ロールバックで 2 に戻ってから 3 にまた来ても案内しない
	mark = nextShellNoticeMark(mark, '2.0.6+ota.2.1');
	assert.deepEqual(mark, { native: '2.0.6', n: 3 });
	assert.equal(isNewShellRevision(mark, '2.0.6+ota.3.1'), false);
	assert.equal(isNewShellRevision(mark, '2.0.6+ota.4.0'), true);
	// ストアの版が変わったら数え直す
	assert.equal(isNewShellRevision(mark, '2.0.7+ota.1.0'), true);
	assert.deepEqual(nextShellNoticeMark(mark, '2.0.7+ota.1.0'), { native: '2.0.7', n: 1 });
	// 古い形・同梱は印を変えない
	assert.deepEqual(nextShellNoticeMark(mark, '2.0.6+ota.20261217.3'), mark);
	assert.deepEqual(parseShellNoticeMark(JSON.stringify(mark)), mark);
	assert.equal(parseShellNoticeMark('{'), null);
	assert.equal(parseShellNoticeMark('{"native":"2.0.6","n":-1}'), null);
});
