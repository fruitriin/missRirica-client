// フォーク・バージョンの更新ログ（script/lib/variant-changelog.mjs と src/shell/variant-changelog.js。Plan 0024 項目 5）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	addVariantChangelogEntry,
	diffVariants,
	normalizeVariantChangelog,
	variantChangelogForShell,
	variantSummary,
} from '../../script/lib/variant-changelog.mjs';
import {
	describeVariantChange,
	findVariantChangelogEntry,
	latestVariantChangeVersion,
	normalizeVariantEntries,
	variantChangesBetween,
	variantUpdateMessage,
} from '../../src/shell/variant-changelog.js';

const P = (c) => c.repeat(64);

test('差分: 追加・作り直し（版が変わった／中身だけ変わった）・削除', () => {
	const prev = { io: { version: '2026.7.0-mhq.3w-ririca.0', part: P('a') }, mistems: { version: 'M.126', part: P('b') }, old: { version: 'x', part: P('c') }, same: { version: 'y', part: P('d') } };
	const next = { io: { version: '2026.7.0-mhq.4a-ririca.0', part: P('e') }, mistems: { version: 'M.126', part: P('f') }, ltn: { version: 'ltn.1' }, same: { version: 'y', part: P('d') } };
	assert.deepEqual(diffVariants(prev, next), [
		{ variant: 'io', change: 'updated', from: '2026.7.0-mhq.3w-ririca.0', to: '2026.7.0-mhq.4a-ririca.0' },
		{ variant: 'ltn', change: 'added', to: 'ltn.1' },
		{ variant: 'mistems', change: 'rebuilt', version: 'M.126' },
		{ variant: 'old', change: 'removed', from: 'x' },
	]);
	// 断片が分からない（catalog の版だけ）ときは版の違いだけを見る
	assert.deepEqual(diffVariants(variantSummary({ a: '1' }), variantSummary({ a: { version: '1', part: P('a') } })), []);
});

test('更新ログに足す: 同じ版名は差し替え、同じ日・同じ差分は版名をまとめ、差分が無ければ snapshot だけ', () => {
	const changes = [{ variant: 'io', change: 'rebuilt', version: 'v' }];
	let log = normalizeVariantChangelog(null);
	log = addVariantChangelogEntry(log, { version: '2.0.6+ota.1.1', date: '2026-12-18', changes, variants: { io: { version: 'v' } } });
	log = addVariantChangelogEntry(log, { version: '2.0.5+ota.1.1', date: '2026-12-18', changes, variants: { io: { version: 'v' } } });
	assert.equal(log.entries.length, 1);
	assert.deepEqual(log.entries[0].versions, ['2.0.6+ota.1.1', '2.0.5+ota.1.1']);
	// 配信のやり直しで同じ版名をもう一度足しても重ならない
	log = addVariantChangelogEntry(log, { version: '2.0.6+ota.1.1', date: '2026-12-18', changes, variants: { io: { version: 'v' } } });
	assert.equal(log.entries.length, 1);
	log = addVariantChangelogEntry(log, { version: '2.0.6+ota.2.0', date: '2026-12-19', changes: [], variants: { io: { version: 'v' } } });
	assert.equal(log.entries.length, 1);
	assert.deepEqual(log.snapshot.versions, ['2.0.6+ota.2.0']);
	log = addVariantChangelogEntry(log, { version: '2.0.6+ota.2.1', date: '2026-12-19', changes: [{ variant: 'ltn', change: 'added', to: 'ltn.1' }], variants: {} });
	assert.deepEqual(variantChangelogForShell(log).map((e) => e.versions[0]), ['2.0.6+ota.2.1', '2.0.6+ota.1.1']);
});

test('リポジトリの script/variant-changelog.json が読める（無ければ空）', async () => {
	const { existsSync, readFileSync } = await import('node:fs');
	const url = new URL('../../script/variant-changelog.json', import.meta.url);
	if (!existsSync(url)) return;
	const log = normalizeVariantChangelog(JSON.parse(readFileSync(url, 'utf-8')));
	for (const entry of log.entries) assert.ok(entry.versions.length > 0 && entry.changes.length > 0);
});

// サーバーの名前の表（元は script/variant-rules.json の labels。シェルは渡された表を使う）
const LABELS = { io: 'misskey.io', mistems: 'misskey.systems' };

test('画面の文: フォークはサーバーの名前、本家はバージョンで呼び、-ririca.N は外す', () => {
	assert.equal(describeVariantChange({ variant: 'io', change: 'updated', from: '2026.7.0-mhq.3w-ririca.0', to: '2026.7.0-mhq.4a-ririca.0' }, LABELS),
		'misskey.io 用のフォークを新しいバージョンに合わせて作り直した（2026.7.0-mhq.3w → 2026.7.0-mhq.4a）');
	// 表に無いフォーク・表を渡さないときは variant の名前で言う
	assert.equal(describeVariantChange({ variant: 'io', change: 'rebuilt' }), 'io 用のフォークを作り直した');
	assert.equal(describeVariantChange({ variant: 'ltn', change: 'rebuilt' }, { ltn: 'live-theater.net' }), 'live-theater.net 用のフォークを作り直した');
	assert.equal(describeVariantChange({ variant: '2026.12.0', change: 'added', to: '2026.12.0-ririca.0' }), '本家 Misskey のバージョン 2026.12.0 を追加した（2026.12.0）');
	assert.equal(describeVariantChange({ variant: 'ltn', change: 'rebuilt' }), 'ltn 用のフォークを作り直した');
	assert.equal(describeVariantChange({ variant: 'old', change: 'removed' }), 'old 用のフォークを外した');
});

test('前に起動した版から今の版までの、フォーク・バージョンだけの更新（同じ n の m の範囲）', () => {
	const entries = normalizeVariantEntries([
		{ date: 'd3', versions: ['2.0.6+ota.1.3'], changes: [{ variant: 'mistems', change: 'rebuilt' }] },
		{ date: 'd2', versions: ['2.0.6+ota.1.2', '2.0.5+ota.4.2'], changes: [{ variant: 'io', change: 'rebuilt' }] },
		{ date: 'd1', versions: ['2.0.6+ota.1.1'], changes: [{ variant: 'ltn', change: 'added', to: 'l' }] },
		{ date: 'd0', versions: ['2.0.6+ota.0.1'], changes: [{ variant: 'juice', change: 'rebuilt' }] },
	]);
	assert.deepEqual(variantChangesBetween(entries, '2.0.6+ota.1.1', '2.0.6+ota.1.3').variants, ['io', 'mistems']);
	assert.deepEqual(variantChangesBetween(entries, '2.0.6', '2.0.6+ota.0.1').variants, ['juice']);
	// n が変わった・前の版が分からないときは数えない（アプリの更新の案内に任せる）
	assert.deepEqual(variantChangesBetween(entries, '2.0.6+ota.0.1', '2.0.6+ota.1.3').variants, []);
	assert.deepEqual(variantChangesBetween(entries, null, '2.0.6+ota.1.3').variants, []);
	assert.equal(findVariantChangelogEntry(entries, '2.0.5+ota.4.2')?.date, 'd2');
	assert.equal(findVariantChangelogEntry(entries, '2.0.5+ota.4.9'), null);
});

test('控えに残す文は、この端末が使うフォーク・バージョンが変わったときだけ', () => {
	assert.equal(variantUpdateMessage(['io', 'mistems'], ['2026.11.1']), null);
	assert.equal(variantUpdateMessage(['io', 'mistems'], ['io'], LABELS), 'misskey.io 用のフォークを更新しました');
	assert.equal(variantUpdateMessage(['2026.12.0', 'io', 'mistems'], ['io', 'mistems', '2026.12.0'], LABELS), '本家 Misskey のバージョン 2026.12.0・misskey.io 用のフォーク ほか 1 件を更新しました');
	assert.equal(variantUpdateMessage(['io', 'mistems'], ['mistems'], LABELS), 'misskey.systems 用のフォークを更新しました');
});

test('控えの版は、使う variant が当たった項目のうち最新の版名（m が飛んでも「›」が当たる。レビュー L6）', () => {
	const entries = normalizeVariantEntries([
		{ date: 'd3', versions: ['2.0.6+ota.1.4'], changes: [{ variant: 'mistems', change: 'rebuilt' }] },
		{ date: 'd2', versions: ['2.0.5+ota.2.2', '2.0.6+ota.1.3'], changes: [{ variant: 'io', change: 'rebuilt' }] },
		{ date: 'd1', versions: ['2.0.6+ota.1.2'], changes: [{ variant: 'io', change: 'rebuilt' }] },
	]);
	const between = variantChangesBetween(entries, '2.0.6+ota.1.1', '2.0.6+ota.1.5');
	assert.deepEqual(between.versions, ['2.0.6+ota.1.4', '2.0.6+ota.1.3', '2.0.6+ota.1.2']);
	assert.equal(latestVariantChangeVersion(between, ['io']), '2.0.6+ota.1.3');
	assert.equal(findVariantChangelogEntry(entries, latestVariantChangeVersion(between, ['io']))?.date, 'd2');
	assert.equal(latestVariantChangeVersion(between, ['mistems', 'io']), '2.0.6+ota.1.4');
	assert.equal(latestVariantChangeVersion(between, ['juice']), null);
});
