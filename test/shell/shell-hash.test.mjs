// シェルの指紋（script/lib/shell-hash.mjs。Plan 0024 項目 1）を一時ディレクトリの www で確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { computeShellHash, storeShellHashFor, storeShellHashInfo, updateStoreShellRecord } from '../../script/lib/shell-hash.mjs';

function makeWww(files) {
	const dir = mkdtempSync(join(tmpdir(), 'shell-hash-'));
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), content);
	}
	return dir;
}

const BASE = {
	'index.html': '<script src="/launcher.js?v=0123abcd"></script>',
	'launcher.js': 'fetch("/data/server-list.json?v=deadbeef");console.log(1)',
	'launcher.css': 'body{}',
	'sentry.js': 'sentry',
	'ririca-icon.png': 'png',
	'ririca-assets.json': '{"shellVersion":"2.0.6+ota.1.0"}',
	'changelog.json': '[]',
	'changelog-variants.json': '[]',
	'data/server-list.json': '[1]',
	'vite/io/a.js': 'io',
	'client-assets/a.mp3': 'mp3',
	'twemoji/1.svg': 'svg',
	'fluent-emoji/1.png': 'png',
	'launcher.js.map': 'map',
};

test('対象外（vite/・ririca-assets.json・更新ログ・サーバー候補・素材・マップ）を変えても指紋は変わらない', () => {
	const a = makeWww(BASE);
	const b = makeWww({
		...BASE,
		'ririca-assets.json': '{"shellVersion":"2.0.6+ota.1.1"}',
		'changelog.json': '[{"x":1}]',
		'changelog-variants.json': '[{"y":1}]',
		'data/server-list.json': '[2]',
		'vite/io/a.js': 'io2',
		'vite/new/b.js': 'new',
		'client-assets/a.mp3': 'mp3-2',
		'twemoji/2.svg': 'svg',
		'fluent-emoji/1.png': 'png2',
		'launcher.js.map': 'map2',
		// キャッシュ避けの ?v=<8 桁> は数えない（サーバー候補を取り直すと launcher.js の ?v= が変わる）
		'launcher.js': 'fetch("/data/server-list.json?v=feedface");console.log(1)',
		'index.html': '<script src="/launcher.js?v=89abcdef"></script>',
	});
	try {
		const ha = computeShellHash(a);
		assert.equal(ha.hash, computeShellHash(b).hash);
		assert.deepEqual(ha.files, ['index.html', 'launcher.css', 'launcher.js', 'ririca-icon.png', 'sentry.js']);
	} finally {
		rmSync(a, { recursive: true, force: true });
		rmSync(b, { recursive: true, force: true });
	}
});

test('シェルの JS を 1 文字変える・ファイルを足すと指紋が変わる', () => {
	const a = makeWww(BASE);
	const b = makeWww({ ...BASE, 'launcher.js': 'fetch("/data/server-list.json?v=deadbeef");console.log(2)' });
	const c = makeWww({ ...BASE, 'privacy.html': 'p' });
	try {
		const ha = computeShellHash(a).hash;
		assert.notEqual(ha, computeShellHash(b).hash);
		assert.notEqual(ha, computeShellHash(c).hash);
	} finally {
		for (const d of [a, b, c]) rmSync(d, { recursive: true, force: true });
	}
});

test('同梱のシェルの指紋の記録: プラットフォームごとに残し、全部同じときだけ n = 0 の判定に使う', () => {
	let record = updateStoreShellRecord(null, { native: '2.0.6', platforms: ['ios', 'android'], hash: 'h1', commit: 'c1', recordedAt: 't' });
	assert.deepEqual(record, { '2.0.6': { ios: { hash: 'h1', commit: 'c1', recordedAt: 't' }, android: { hash: 'h1', commit: 'c1', recordedAt: 't' } } });
	assert.equal(storeShellHashFor(record, '2.0.6'), 'h1');
	record = updateStoreShellRecord(record, { native: '2.0.6', platforms: ['ios'], hash: 'h2', dirty: true, recordedAt: 't2' });
	assert.equal(record['2.0.6'].ios.dirty, true);
	assert.equal(storeShellHashFor(record, '2.0.6'), null);
	// 未コミットの変更を含む記録（dirty）は、指紋が揃っていても使わない（レビュー M1）
	record = updateStoreShellRecord(record, { native: '2.0.6', platforms: ['android'], hash: 'h2', recordedAt: 't3' });
	assert.equal(storeShellHashFor(record, '2.0.6'), null);
	assert.match(storeShellHashInfo(record, '2.0.6').unusable, /ios.*dirty/);
	record = updateStoreShellRecord(record, { native: '2.0.6', platforms: ['ios'], hash: 'h2', recordedAt: 't4' });
	assert.deepEqual(storeShellHashInfo(record, '2.0.6'), { hash: 'h2', unusable: null });
	assert.equal(storeShellHashFor(record, '2.0.6'), 'h2');
	assert.deepEqual(storeShellHashInfo(record, '2.0.5'), { hash: null, unusable: null });
	assert.equal(storeShellHashFor(record, '2.0.5'), null);
});
