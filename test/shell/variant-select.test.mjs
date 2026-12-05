// variant の判定を表（script/variant-rules.json）に移しても、結果が前の実装と変わらないことを確かめる
// （Plan 0017 項目 7）。実行: npm test
/* global URL */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasQuirk, recommendVariant } from '../../src/shell/variant-select.js';

const table = JSON.parse(readFileSync(new URL('../../script/variant-rules.json', import.meta.url), 'utf-8'));

// 2026-12-04 時点で同梱している 12 variant
const ALL = ['2026.10.1', '2026.11.1', '2026.3.2', '2026.5.4', '2026.6.0', '2026.7.0', '2026.9.1',
	'anatawa12', 'io', 'mistems', 'taiyme', 'tempura'];

// 表に移す前の launcher.js の recommendVariant（2.0 の ec3dfbf460 時点）をそのまま写したもの。比べるためだけに置く
function legacyRecommendVariant(versionString, variants) {
	const names = Object.keys(variants);
	const upstream = names.filter((n) => /^\d{4}\./.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
	const latestUpstream = upstream.at(-1) ?? null;
	if (typeof versionString !== 'string' || versionString === '') return latestUpstream;
	if (versionString.includes('MISTEMS')) return names.includes('mistems') ? 'mistems' : latestUpstream;
	if (/-(io|mhq)[.\d-]/.test(versionString) || /-(io|mhq)$/.test(versionString)) return names.includes('io') ? 'io' : latestUpstream;
	if (versionString.includes('-tempura')) return names.includes('tempura') ? 'tempura' : latestUpstream;
	if (versionString.includes('-vrtl')) return names.includes('anatawa12') ? 'anatawa12' : latestUpstream;
	const parse = (v) => (v.match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
	const target = parse(versionString);
	if (target.length !== 3 || upstream.length === 0) return latestUpstream;
	let best = latestUpstream;
	let bestScore = Infinity;
	for (const name of upstream) {
		const own = parse(name);
		if (own.length !== 3) continue;
		const score = Math.abs(own[0] - target[0]) * 10000 + Math.abs(own[1] - target[1]) * 100 + Math.abs(own[2] - target[2]);
		if (score < bestScore) { bestScore = score; best = name; }
	}
	return best;
}

// 実在するサーバーの版の形と、境界の値
const VERSIONS = [
	undefined, null, '', 'garbage',
	'2026.11.1', '2026.11.0', '2026.12.0', '2026.10.1', '2026.9.0', '2026.8.0', '2026.7.0', '2026.6.0', '2026.5.4',
	'2026.4.0', '2026.3.2', '2026.1.0', '2025.12.2', '2027.1.0',
	'2026.12.0-alpha.2-MISTEMS.125', '2026.11.1-MISTEMS.120',
	'2026.7.0-mhq.3j', '2026.7.0-mhq.3i', '2025.4.0-io.5f', '2025.4.0-io', '2026.7.0-mhq', '2026.7.0-iox',
	'2026.11.1-tempura-2.0.27-dev', '2026.11.1-tempura-2.0.28-dev',
	'2026.11.1-vrtl.1', '2026.11.1-beta.3', '2026.11.1-rc.1',
];

const subsets = [
	ALL,
	['2026.11.1', 'mistems'],
	['2026.11.1'],
	['2026.3.2', '2026.7.0', 'io'],
	['mistems', 'tempura'],
	[],
];

test('12 variant の判定が表に移す前と同じ', () => {
	for (const names of subsets) {
		const variants = Object.fromEntries(names.map((n) => [n, {}]));
		for (const v of VERSIONS) {
			assert.equal(recommendVariant(v, table.rules, names), legacyRecommendVariant(v, variants), `version=${v} names=${names.join(',')}`);
		}
	}
});

test('代表的なサーバーの版で期待どおりの variant を選ぶ', () => {
	assert.equal(recommendVariant('2026.12.0-alpha.2-MISTEMS.125', table.rules, ALL), 'mistems');
	assert.equal(recommendVariant('2026.7.0-mhq.3j', table.rules, ALL), 'io');
	assert.equal(recommendVariant('2026.11.1-tempura-2.0.28-dev', table.rules, ALL), 'tempura');
	assert.equal(recommendVariant('2026.11.1-vrtl.1', table.rules, ALL), 'anatawa12');
	assert.equal(recommendVariant('2026.10.0', table.rules, ALL), '2026.10.1');
	assert.equal(recommendVariant(null, table.rules, ALL), '2026.11.1');
});

test('やみすきー（yami.ski）の版で yami を選ぶ', () => {
	assert.equal(recommendVariant('2026.11.1-yami-1.9.41', table.rules, [...ALL, 'yami']), 'yami');
	// 同梱に無ければ本家の最新へ倒す
	assert.equal(recommendVariant('2026.11.1-yami-1.9.41', table.rules, ALL), '2026.11.1');
});

test('シュリンピア（mk.shrimpia.network）の版で shrimpia を選ぶ', () => {
	const names = [...ALL, 'yami', 'shrimpia'];
	assert.equal(recommendVariant('2026.11.1.sh-1', table.rules, names), 'shrimpia');
	assert.equal(recommendVariant('2026.7.0-sh.1', table.rules, names), 'shrimpia');
	// 同梱に無ければ本家の最新へ倒す
	assert.equal(recommendVariant('2026.11.1.sh-1', table.rules, ALL), '2026.11.1');
	// 本家の版や他の fork の版は巻き込まない
	assert.equal(recommendVariant('2026.11.1', table.rules, names), '2026.11.1');
	assert.equal(recommendVariant('2026.11.1-yami-1.9.41', table.rules, names), 'yami');
});

test('表に行を足すだけで新しい fork を選べる', () => {
	const rules = [...table.rules, { match: '-newfork', variant: 'newfork' }];
	assert.equal(recommendVariant('2026.11.1-newfork.1', rules, [...ALL, 'newfork']), 'newfork');
	// 同梱に無ければ本家の最新へ倒す
	assert.equal(recommendVariant('2026.11.1-newfork.1', rules, ALL), '2026.11.1');
});

test('壊れた行は飛ばす', () => {
	const rules = [{ match: '(', variant: 'mistems' }, { variant: 'io' }, ...table.rules];
	assert.equal(recommendVariant('2026.12.0-MISTEMS.1', rules, ALL), 'mistems');
	assert.equal(recommendVariant('2026.10.0', undefined, ALL), '2026.10.1');
});

test('手当ての印は tempura にだけ付いている', () => {
	assert.deepEqual(Object.keys(table.quirks), ['tempura']);
	assert.equal(hasQuirk({ quirks: table.quirks.tempura }, 'dom-content-loaded'), true);
	assert.equal(hasQuirk({}, 'dom-content-loaded'), false);
});

test('版の不一致の判定: ハッシュと io / mhq の違いは同じ版とみなす', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	assert.equal(sameServerVersion('2026.7.0-io.3k-dfdb2e4ee2', '2026.7.0-mhq.3k'), true);
	assert.equal(sameServerVersion('2026.7.0-io.3j-1cd1657d04', '2026.7.0-mhq.3k'), false);
	assert.equal(sameServerVersion('2026.11.1', '2026.11.1'), true);
	assert.equal(sameServerVersion('2026.12.4+05cb07', '2026.11.1'), false);
	assert.equal(sameServerVersion('2026.11.1+abc1234', '2026.11.1'), true);
	assert.equal(sameServerVersion('2026.12.0-alpha.2-MISTEMS.125', '2026.12.0-alpha.2-MISTEMS.125'), true);
	assert.equal(sameServerVersion('', '2026.11.1'), false);
});
