// variant-watch の OTA の配り方（Plan 0028 項目 5。script/variant-watch/lib/publish-mode.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minFreeGb, normalizeSettings, publishArgs, readSettings } from '../../script/variant-watch/lib/publish-mode.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('リポジトリの設定は差分（2026-12-28 に Debug ID 入りの全量の配信 2.0.6+ota.5.3 を出して切り替えた）。設定が無い・読めない値なら全量', () => {
	assert.equal(readSettings(repoRoot).publishMode, 'partial');
	assert.equal(normalizeSettings(null).publishMode, 'full');
	assert.equal(normalizeSettings({ publishMode: 'delta' }).publishMode, 'full');
});

test('全量の引数は今までどおり', () => {
	assert.deepEqual(publishArgs({ mode: 'full', native: '2.0.6', flavors: ['io'], dryRun: true }), ['script/ota-publish.mjs', 'publish', '--remote', '--native', '2.0.6', '--dry-run']);
	assert.deepEqual(publishArgs({ mode: 'full', native: '2.0.6', flavors: ['io'], dryRun: false }), ['script/ota-publish.mjs', 'publish', '--remote', '--native', '2.0.6', '--promote', '--sentry']);
});

test('差分は --reuse-previous --only を --dry-run にも渡し、どちらも --promote の基準で選ぶ', () => {
	const dry = publishArgs({ mode: 'partial', native: '2.0.6', flavors: ['mistems', 'io'], dryRun: true });
	assert.deepEqual(dry, ['script/ota-publish.mjs', 'publish', '--remote', '--native', '2.0.6', '--reuse-previous', '--only', 'io,mistems', '--promote', '--dry-run', '--require-debug-ids']);
	const real = publishArgs({ mode: 'partial', native: '2.0.6', flavors: ['io'], dryRun: false });
	assert.deepEqual(real, ['script/ota-publish.mjs', 'publish', '--remote', '--native', '2.0.6', '--reuse-previous', '--only', 'io', '--promote', '--sentry']);
	assert.throws(() => publishArgs({ mode: 'partial', native: '2.0.6', flavors: [], dryRun: true }), /variant/);
});

test('ディスクの空きの下限は配り方で変える', () => {
	assert.equal(minFreeGb(normalizeSettings({ publishMode: 'full' })), 30);
	assert.equal(minFreeGb(normalizeSettings({ publishMode: 'partial' })), 15);
	assert.equal(minFreeGb(normalizeSettings({ publishMode: 'partial', minFreeGbPartial: 20 })), 20);
});
