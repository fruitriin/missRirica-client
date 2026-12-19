// ビルドの信頼境界（fork のソースが依存・ビルドの入口を変えていないか。コードレビュー C1）の判定。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeBuildTrust, keyDivergence, newRiskyItems, riskyPackageKeys, riskyPaths } from '../../script/variant-watch/lib/trust.mjs';

test('ビルドの入口に当たるファイル', () => {
	assert.deepEqual(
		riskyPaths([
			'pnpm-lock.yaml',
			'packages/frontend/pnpm-workspace.yaml',
			'.npmrc',
			'packages/frontend/vite.config.ts',
			'packages/backend/rolldown.config.mjs',
			'scripts/check-spdx.mjs',
			'packages/backend/scripts/revert_migration.js',
			'patches/pg-pool@3.14.0.patch',
			'.pnpmfile.cjs',
			'packages/frontend/src/components/MkNote.vue',
			'packages/frontend/src/scripts/emoji-search.ts', // アプリのコード（src/ の下の scripts/）は数えない
			'packages/sw/src/scripts/lang.ts',
			'package.json', // package.json は中身（鍵）で判定する
		]),
		['pnpm-lock.yaml', 'packages/frontend/pnpm-workspace.yaml', '.npmrc', 'packages/frontend/vite.config.ts', 'packages/backend/rolldown.config.mjs', 'scripts/check-spdx.mjs', 'packages/backend/scripts/revert_migration.js', 'patches/pg-pool@3.14.0.patch', '.pnpmfile.cjs'],
	);
});

test('package.json は実行・依存を決める鍵だけを見る（版・説明・engines は数えない）', () => {
	const base = JSON.stringify({ name: 'misskey', version: '2026.12.0', scripts: { build: 'x' }, dependencies: { a: '1' }, engines: { node: '22' } });
	assert.deepEqual(riskyPackageKeys(base, JSON.stringify({ name: 'misskey', version: '2026.12.0-kinel.2', scripts: { build: 'x' }, dependencies: { a: '1' }, engines: { node: '24' } })), []);
	assert.deepEqual(riskyPackageKeys(base, JSON.stringify({ name: 'misskey', version: '2026.12.0', scripts: { build: 'x', postinstall: 'curl …' }, dependencies: { a: '1', b: '2' } })), ['scripts', 'dependencies']);
	assert.deepEqual(riskyPackageKeys(base, '{'), ['(読めない)']);
	assert.deepEqual(riskyPackageKeys(null, base), ['scripts', 'dependencies']);
});

test('fork が変えた部分の要約は、本家の値の変化に引きずられない', () => {
	const fork = keyDivergence({ a: '1', b: '1' }, { a: '1', b: '2', c: '3' });
	// 本家が a を上げても、fork が変えた b・c が同じなら同じ要約
	assert.equal(keyDivergence({ a: '9', b: '1' }, { a: '9', b: '2', c: '3' }), fork);
	assert.notEqual(keyDivergence({ a: '1', b: '1' }, { a: '1', b: '2', c: '4' }), fork);
	assert.equal(keyDivergence({ x: '1' }, {}), JSON.stringify({ changed: [], removed: ['x'] }));
});

test('新しい fork は入口の変更が 1 つでもあれば確認が必要、既知の variant は前回から増えたものだけ', () => {
	const prev = [{ path: 'scripts/check-spdx.mjs', digest: 'p1' }];
	assert.equal(judgeBuildTrust({ isNewFork: true, nextItems: [], prevItems: [] }).ok, true);
	const fresh = judgeBuildTrust({ isNewFork: true, nextItems: prev, prevItems: [] });
	assert.equal(fresh.ok, false);
	assert.match(fresh.note, /本家に対して/);
	assert.equal(judgeBuildTrust({ isNewFork: false, nextItems: prev, prevItems: prev }).ok, true, '同じ変更のままなら作り直してよい');
	const grown = judgeBuildTrust({ isNewFork: false, nextItems: [...prev, { path: 'package.json#scripts', digest: 's' }], prevItems: prev });
	assert.equal(grown.ok, false);
	assert.match(grown.note, /前回のビルドから.*package\.json#scripts/);
	assert.deepEqual(newRiskyItems(prev, [{ path: 'scripts/check-spdx.mjs', digest: 'p2' }]).map((i) => i.path), ['scripts/check-spdx.mjs'], '中身が変われば増えたとみなす');
});
