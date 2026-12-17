// チェンジログ（CHANGELOG.md → www/changelog.json）の読み取りと、版から項目を探す処理を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changelogEntryMatches, changelogEntryTitle, findChangelogEntry, parseChangelog, versionsInHeading } from '../../src/shell/changelog.js';

test('見出しから版を拾う（連番だけの「/ .4」も補う）', () => {
	assert.deepEqual(versionsInHeading('OTA 2.0.2+ota.20261206.3 / 2.0.3+ota.20261206.2'), ['2.0.2+ota.20261206.3', '2.0.3+ota.20261206.2']);
	assert.deepEqual(versionsInHeading('OTA 2.0.2+ota.20261204.3 / .4'), ['2.0.2+ota.20261204.3', '2.0.2+ota.20261204.4']);
	assert.deepEqual(versionsInHeading('ストア 2.0.3（App Store・Google Play で公開）'), ['2.0.3']);
	assert.deepEqual(versionsInHeading('まとめ'), []);
});

test('日付・見出し・箇条を読み、字下げの行は直前の箇条につなぐ', () => {
	const entries = parseChangelog([
		'# チェンジログ',
		'',
		'前置きは読まない',
		'',
		'## 2026-12-06',
		'',
		'### OTA 2.0.2+ota.20261206.1 / 2.0.3+ota.20261206.1',
		'',
		'- `misskey.io` の不具合を直した',
		'  （続きの行）',
		'',
		'### ストア 2.0.3（App Store・Google Play で公開）',
		'- 一つ目',
		'- 二つ目',
		'',
		'## 2026-12-05',
		'### その他',
		'- 三つ目',
	].join('\n'));
	assert.equal(entries.length, 3);
	assert.deepEqual(entries[0], {
		id: 'changelog-0',
		date: '2026-12-06',
		title: 'OTA 2.0.2+ota.20261206.1 / 2.0.3+ota.20261206.1',
		kind: 'ota',
		versions: ['2.0.2+ota.20261206.1', '2.0.3+ota.20261206.1'],
		items: ['misskey.io の不具合を直した（続きの行）'],
	});
	assert.equal(entries[1].kind, 'store');
	assert.deepEqual(entries[1].items, ['一つ目', '二つ目']);
	assert.equal(entries[2].date, '2026-12-05');
	assert.equal(entries[2].kind, 'other');
});

test('版から項目を探し、画面の見出しは端末のストアの版に合わせる', () => {
	const entries = parseChangelog('## d\n### OTA 2.0.2+ota.20261206.3 / 2.0.3+ota.20261206.2\n- a\n### ストア 2.0.3\n- b\n');
	assert.equal(findChangelogEntry(entries, '2.0.3+ota.20261206.2')?.id, 'changelog-0');
	assert.equal(findChangelogEntry(entries, '2.0.3')?.id, 'changelog-1');
	assert.equal(findChangelogEntry(entries, '2.0.3+ota.20261206.9'), null);
	assert.equal(findChangelogEntry(entries, undefined), null);
	assert.equal(changelogEntryTitle(entries[0], '2.0.3'), 'ライブアップデート 2.0.3+ota.20261206.2');
	assert.equal(changelogEntryTitle(entries[0], '2.0.2'), 'ライブアップデート 2.0.2+ota.20261206.3');
	assert.equal(changelogEntryTitle(entries[0], null), 'ライブアップデート 2.0.2+ota.20261206.3');
	assert.equal(changelogEntryTitle(entries[1], '2.0.3'), 'ストア 2.0.3');
});

test('新しい形の見出し（アプリ 2.0.6+ota.<n>）: m の付いた版名でも n の項目に当たり、n = 0 はストアの版の項目に当たる（Plan 0024）', () => {
	assert.deepEqual(versionsInHeading('アプリ 2.0.6+ota.1 / 2.0.5+ota.4'), ['2.0.6+ota.1', '2.0.5+ota.4']);
	// 文の終わりのピリオドなどが続いても n まで読む。m まで書いた版名は n の見出しとして読まない（レビュー L7）
	assert.deepEqual(versionsInHeading('アプリ 2.0.6+ota.1.'), ['2.0.6+ota.1']);
	assert.deepEqual(versionsInHeading('アプリ 2.0.6+ota.1、2.0.5+ota.4。'), ['2.0.6+ota.1', '2.0.5+ota.4']);
	assert.deepEqual(versionsInHeading('アプリ 2.0.6+ota.1.3'), ['2.0.6']);
	// 「/ .N」の補いは古い形だけ
	assert.deepEqual(versionsInHeading('アプリ 2.0.6+ota.1 / .2'), ['2.0.6+ota.1']);
	const entries = parseChangelog('## d\n### アプリ 2.0.6+ota.2\n- b\n### アプリ 2.0.6+ota.1 / 2.0.5+ota.4\n- a\n### ストア 2.0.6\n- s\n');
	assert.equal(entries[0].kind, 'ota');
	assert.equal(findChangelogEntry(entries, '2.0.6+ota.1.3')?.id, 'changelog-1');
	assert.equal(findChangelogEntry(entries, '2.0.5+ota.4.0')?.id, 'changelog-1');
	assert.equal(findChangelogEntry(entries, '2.0.6+ota.2.0')?.id, 'changelog-0');
	assert.equal(findChangelogEntry(entries, '2.0.6+ota.0.5')?.id, 'changelog-2');
	assert.equal(findChangelogEntry(entries, '2.0.6+ota.3.0'), null);
	assert.equal(changelogEntryMatches(entries[1], '2.0.6+ota.1.9'), true);
	assert.equal(changelogEntryMatches(entries[1], '2.0.6+ota.2.0'), false);
	assert.equal(changelogEntryTitle(entries[1], '2.0.6'), 'ライブアップデート 2.0.6（更新 1）');
	assert.equal(changelogEntryTitle(entries[1], '2.0.5'), 'ライブアップデート 2.0.5（更新 4）');
});

test('リポジトリの CHANGELOG.md が読め、どの OTA の項目にも版が付いている', () => {
	const entries = parseChangelog(readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf-8'));
	assert.ok(entries.length > 0);
	for (const entry of entries) {
		assert.ok(entry.items.length > 0, entry.title);
		if (entry.kind !== 'other') assert.ok(entry.versions.length > 0, entry.title);
	}
});
