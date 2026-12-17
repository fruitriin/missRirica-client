// OTA の版名の採番（script/lib/ota-numbering.mjs。Plan 0024 項目 1）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideNextOtaVersion } from '../../script/lib/ota-numbering.mjs';

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

test('直前が無い: 同梱と同じシェルなら ota.0.1、違う・記録が無いなら ota.1.0', () => {
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases: [], shellHash: H1, storeShellHash: H1 }).version, '2.0.6+ota.0.1');
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases: [], shellHash: H1, storeShellHash: H2 }).version, '2.0.6+ota.1.0');
	const none = decideNextOtaVersion({ native: '2.0.6', releases: [], shellHash: H1 });
	assert.equal(none.version, '2.0.6+ota.1.0');
	assert.equal(none.shellChanged, true);
});

test('古い形の release しか無い（移行の最初の 1 回）はシェルの更新として ota.1.0', () => {
	const releases = [{ version: '2.0.5+ota.20261217.3', shellHash: null }, { version: '2.0.5+ota.20261216.5', shellHash: null }];
	const result = decideNextOtaVersion({ native: '2.0.5', releases, shellHash: H1 });
	assert.equal(result.version, '2.0.5+ota.1.0');
	assert.match(result.reason, /古い形/);
});

test('シェルが同じなら m+1、違えば n+1・m=0（取り下げた版も番号に数える）', () => {
	const releases = [
		{ version: '2.0.6+ota.1.0', shellHash: H1 },
		{ version: '2.0.6+ota.1.1', shellHash: H1, withdrawn: true },
		{ version: '2.0.5+ota.9.9', shellHash: H1 }, // ストアの版が違うものは数えない
	];
	const same = decideNextOtaVersion({ native: '2.0.6', releases, shellHash: H1 });
	assert.equal(same.version, '2.0.6+ota.1.2');
	assert.equal(same.shellChanged, false);
	assert.equal(same.previous, '2.0.6+ota.1.1');
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases, shellHash: H2 }).version, '2.0.6+ota.2.0');
	// 古い形が並んでいても、新しい形の番号だけを見る
	const mixed = [{ version: '2.0.6+ota.20261218.1', shellHash: null }, { version: '2.0.6+ota.0.3', shellHash: H1 }];
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases: mixed, shellHash: H1 }).version, '2.0.6+ota.0.4');
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases: mixed, shellHash: H2 }).version, '2.0.6+ota.1.0');
});

test('直前の release にシェルの指紋が無ければシェルの更新として数える', () => {
	const result = decideNextOtaVersion({ native: '2.0.6', releases: [{ version: '2.0.6+ota.2.0' }], shellHash: H1 });
	assert.equal(result.version, '2.0.6+ota.3.0');
});

test('上書きの指定（--shell / --variants-only）', () => {
	const releases = [{ version: '2.0.6+ota.1.0', shellHash: H1 }];
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases, shellHash: H1, override: 'shell' }).version, '2.0.6+ota.2.0');
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases, shellHash: H2, override: 'variants' }).version, '2.0.6+ota.1.1');
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases: [], shellHash: H1, storeShellHash: H1, override: 'shell' }).version, '2.0.6+ota.1.0');
	assert.equal(decideNextOtaVersion({ native: '2.0.6', releases: [], shellHash: H2, storeShellHash: H1, override: 'variants' }).version, '2.0.6+ota.0.1');
});
