import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readVersionSpec, versionFromSpec } from '../../script/lib/flavor-version.mjs';
import { builtMatchesServer } from '../../script/variant-watch/lib/pipeline.mjs';

const hanami = { format: '{core}-hanami.{count}' };

test('versionFromCommitCount: base の版とコミット数から版を作る（hanami）', () => {
	assert.equal(versionFromSpec(hanami, { baseVersion: '2026.11.1', count: 29942 }), '2026.11.1-hanami.29942');
	// 指定の無い flavor は package.json の版のまま
	assert.equal(versionFromSpec(null, { baseVersion: '2026.7.0-io.4a' }), '2026.7.0-io.4a');
	assert.equal(versionFromSpec(undefined, { baseVersion: '2026.11.1' }), '2026.11.1');
});

test('versionFromCommitCount: {core} は試験版の接尾辞を外す（hanami の CI と同じ。2026-12-24 の 2026.12.1-beta.0）', () => {
	assert.equal(versionFromSpec(hanami, { baseVersion: '2026.12.1-beta.0', count: 30063 }), '2026.12.1-hanami.30063');
	assert.equal(versionFromSpec({ format: '{base}-x.{count}' }, { baseVersion: '2026.12.1-beta.0', count: 3 }), '2026.12.1-beta.0-x.3');
	assert.equal(builtMatchesServer(`${versionFromSpec(hanami, { baseVersion: '2026.12.1-beta.0', count: 30063 })}-ririca.0`, '2026.12.1-hanami.30063+76cdcaadab').ok, true);
	assert.throws(() => versionFromSpec(hanami, { baseVersion: '2026.12', count: 3 }), /x\.y\.z/);
});

test('versionFromCommitCount: 形の崩れた指定・数は止める', () => {
	assert.throws(() => versionFromSpec({ format: '{base}-hanami' }, { baseVersion: '2026.11.1', count: 1 }), /\{count\}/);
	assert.throws(() => versionFromSpec({ format: '{base}-{name}.{count}' }, { baseVersion: '2026.11.1', count: 1 }), /差し込み口/);
	assert.throws(() => versionFromSpec(hanami, { baseVersion: '2026.11.1', count: 0 }), /コミット数/);
	assert.throws(() => versionFromSpec(hanami, { baseVersion: '2026.11.1', count: Number.NaN }), /コミット数/);
	assert.throws(() => versionFromSpec(hanami, { baseVersion: '2026.11.1 x', count: 3 }), /base の version/);
	assert.throws(() => versionFromSpec({ format: '{base} {count}' }, { baseVersion: '2026.11.1', count: 3 }), /作った版の形/);
});

test('versionFromCommitCount: 作った版に -ririca.0 を付けると、サーバーの名乗り（+<短い SHA> つき）と照合が通る', () => {
	const built = `${versionFromSpec(hanami, { baseVersion: '2026.11.1', count: 29942 })}-ririca.0`;
	assert.equal(built, '2026.11.1-hanami.29942-ririca.0');
	assert.equal(builtMatchesServer(built, '2026.11.1-hanami.29942+acea4e8f2c').ok, true);
	// 数がずれていれば通さない（固定の数を埋め込んでいた 2026-12-19 の 29936）
	assert.equal(builtMatchesServer('2026.11.1-hanami.29936-ririca.0', '2026.11.1-hanami.29942+acea4e8f2c').ok, false);
});

test('readVersionSpec: flavors.json から flavor の指定を読む（無ければ null）', () => {
	const dir = mkdtempSync(join(tmpdir(), 'flavor-version-'));
	try {
		const p = join(dir, 'flavors.json');
		writeFileSync(p, JSON.stringify({ flavors: [{ flavor: 'hanami', base: 'hanami/hanami', versionFromCommitCount: hanami }, { flavor: 'io', base: 'io/main' }] }));
		assert.deepEqual(readVersionSpec(p, 'hanami'), hanami);
		assert.equal(readVersionSpec(p, 'io'), null);
		assert.equal(readVersionSpec(p, 'nope'), null);
		assert.equal(readVersionSpec(p, ''), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
