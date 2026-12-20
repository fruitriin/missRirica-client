// ビルドの信頼境界（fork のソースが依存・ビルドの入口を変えていないか。コードレビュー C1）の判定。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeBuildTrust, keyDivergence, newRiskyItems, newRiskyItemsAgainst, reviewedCommitsFor, riskyPackageKeys, riskyPaths } from '../../script/variant-watch/lib/trust.mjs';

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

test('確かめ済みの commit と同じ中身の項目は数えず、そこからの増分だけを数える', () => {
	const prev = [{ path: 'scripts/check-spdx.mjs', digest: 'p1' }];
	const reviewed = [...prev, { path: 'scripts/check-version.mjs', digest: 'v1' }];
	const next = [...reviewed];
	assert.equal(judgeBuildTrust({ isNewFork: false, nextItems: next, prevItems: prev }).ok, false, '記録が無ければ確認が必要');
	assert.equal(judgeBuildTrust({ isNewFork: false, nextItems: next, prevItems: prev, reviewedItems: [reviewed] }).ok, true, '確かめ済みなら作り直してよい');
	const changedAgain = judgeBuildTrust({ isNewFork: false, nextItems: [prev[0], { path: 'scripts/check-version.mjs', digest: 'v2' }], prevItems: prev, reviewedItems: [reviewed] });
	assert.equal(changedAgain.ok, false, '確かめたあとで中身が変われば、また確認が必要');
	assert.deepEqual(changedAgain.items.map((i) => i.path), ['scripts/check-version.mjs']);
	const grown = judgeBuildTrust({ isNewFork: false, nextItems: [...next, { path: 'pnpm-lock.yaml', digest: 'l1' }], prevItems: prev, reviewedItems: [reviewed] });
	assert.deepEqual(grown.items.map((i) => i.path), ['pnpm-lock.yaml'], '増えた分だけを数える');
	assert.equal(judgeBuildTrust({ isNewFork: true, nextItems: next, prevItems: [], reviewedItems: [reviewed] }).ok, true, '新しい fork も確かめ済みなら作ってよい');
	assert.equal(judgeBuildTrust({ isNewFork: true, nextItems: next, prevItems: [], reviewedItems: [] }).ok, false);
	assert.deepEqual(newRiskyItemsAgainst([prev, [{ path: 'a', digest: '1' }]], [{ path: 'a', digest: '1' }, { path: 'b', digest: '1' }]).map((i) => i.path), ['b']);
});

test('確かめ済みの一覧から flavor の commit を新しい順に（40 桁だけ）', () => {
	const a = 'a'.repeat(40);
	const b = 'b'.repeat(40);
	const entries = [
		{ flavor: 'tempura', commit: a, date: '2026-12-20' },
		{ flavor: 'tempura', commit: b, date: '2026-12-21' },
		{ flavor: 'tempura', commit: 'abc1234', date: '2026-12-22' },
		{ flavor: 'shrimpia', commit: 'c'.repeat(40), date: '2026-12-20' },
		null,
	];
	assert.deepEqual(reviewedCommitsFor(entries, 'tempura'), [b, a]);
	assert.deepEqual(reviewedCommitsFor(entries, 'io'), []);
	assert.deepEqual(reviewedCommitsFor(undefined, 'tempura'), []);
});
