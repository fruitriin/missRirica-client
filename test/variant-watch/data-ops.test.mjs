// variant-watch のデータの当て直し（Plan 0010 項目 6）と、規則の追加による振り分けの変化の検出。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyOpToText, opForBaseChange, opForReviewed, opsForNewFork, oneLine, revertOpsFor } from '../../script/variant-watch/lib/data-ops.mjs';
import { routingChanges } from '../../script/variant-watch/lib/rules-impact.mjs';

// 実物の script/flavors.json・variant-rules.json は variant-watch が行を足していく（buiso を足した直後の verify で「足す」テストが落ちた。
// 2026-12-19）。入力は test/fixtures/variant-watch/ のスナップショットを使う
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8');
const FLAVORS = '../fixtures/variant-watch/flavors.json';
const RULES = '../fixtures/variant-watch/variant-rules.json';

test('配列に 1 行の要素を足す（既存の書き方のまま。何度当てても 1 回だけ）', () => {
	const text = read(FLAVORS);
	const op = { file: 'script/flavors.json', path: ['flavors'], key: 'flavor', value: { flavor: 'buiso', base: 'buiso/main' } };
	const once = applyOpToText(text, op);
	assert.equal(once.changed, true);
	assert.ok(once.text.startsWith(text.slice(0, text.lastIndexOf('}', text.lastIndexOf(']')) + 1)), '前の内容は書き換えない');
	assert.match(once.text, /\n\t\t\{ "flavor": "buiso", "base": "buiso\/main" \}\n\t\]\n\}\n?$/);
	assert.deepEqual(JSON.parse(once.text).flavors.at(-1), { flavor: 'buiso', base: 'buiso/main' });
	const twice = applyOpToText(once.text, op);
	assert.equal(twice.changed, false);
	assert.equal(twice.text, once.text);
});

test('オブジェクトに鍵を足す（labels）。あれば変えない', () => {
	const text = read(RULES);
	const op = { file: 'script/variant-rules.json', path: ['labels'], name: 'buiso', value: 'buicha.social' };
	const r = applyOpToText(text, op);
	assert.equal(JSON.parse(r.text).labels.buiso, 'buicha.social');
	assert.equal(JSON.parse(r.text).quirks.tempura[0], 'dom-content-loaded');
	const same = applyOpToText(text, { ...op, name: 'io', value: 'other' });
	assert.equal(same.changed, false);
});

test('空の配列にも足せる（ignore.json）', () => {
	// 実物の ignore.json は variant-watch が足していくので、空の形を固定で使う
	const text = '{\n\t"$comment": "除外の一覧",\n\t"entries": []\n}\n';
	const r = applyOpToText(text, { file: 'x', path: ['entries'], key: 'host', value: { host: 'a.example', reason: 'Sharkey' } });
	assert.deepEqual(JSON.parse(r.text).entries, [{ host: 'a.example', reason: 'Sharkey' }]);
	assert.match(r.text, /"entries": \[\n\t\t\{ "host": "a\.example", "reason": "Sharkey" \}\n\t\]/);
});

test('文字列の中の括弧に惑わされない', () => {
	const text = '{\n\t"$comment": "] } [ {",\n\t"rules": [\n\t\t{ "match": "a]", "variant": "x" }\n\t]\n}\n';
	const r = applyOpToText(text, { file: 'x', path: ['rules'], key: 'variant', value: { match: 'b', variant: 'y' } });
	assert.deepEqual(JSON.parse(r.text).rules.map((e) => e.variant), ['x', 'y']);
	assert.equal(oneLine({ a: 1, b: 'c' }), '{ "a": 1, "b": "c" }');
});

test('新しい fork の op: 規則・リポジトリの規則・名前・flavors・確かめの例', () => {
	const ops = opsForNewFork({ flavor: 'buiso', base: 'buiso/main', versionRule: '-buiso([.+\\d-]|$)', repositoryRule: { repository: 'r', version: 'v' }, label: 'buicha.social', exampleVersion: '2026.10.1-buiso.1', exampleRepositoryUrl: 'https://github.com/i544c-me/buicha-social-misskey' });
	assert.deepEqual(ops.map((o) => `${o.file}:${o.path[0]}`), [
		'script/variant-rules.json:rules', 'script/variant-rules.json:repositoryRules', 'script/variant-rules.json:labels',
		'script/flavors.json:flavors', 'test/variant-watch/rule-cases.json:cases',
	]);
});

test('規則の追加で、ほかのサーバーの振り分けが変わったら拾う', () => {
	const before = JSON.parse(read(RULES));
	const names = JSON.parse(read(FLAVORS)).flavors.map((f) => f.flavor).concat('buiso');
	const servers = [
		{ host: 'buicha.social', version: '2026.10.1-buiso.1' },
		{ host: 'misskey.io', version: '2026.7.0-io.4a-0cc67fbe1c' },
		{ host: 'misskey.flowers', version: '2026.11.1-hanami.29942+acea4e8f2c' },
	];
	const good = { ...before, rules: [...before.rules, { match: '-buiso([.+\\d-]|$)', variant: 'buiso' }] };
	assert.deepEqual(routingChanges({ before, after: good, names, servers, intended: { 'buicha.social': 'buiso' } }), []);
	// 広すぎる規則（-h で始まる語すべて）は hanami のサーバーを奪う
	const bad = { ...before, rules: [{ match: '-h', variant: 'buiso' }, ...before.rules] };
	const changes = routingChanges({ before, after: bad, names, servers, intended: { 'buicha.social': 'buiso' } });
	assert.deepEqual(changes.map((c) => [c.host, c.before, c.after]), [['misskey.flowers', 'hanami', 'buiso']]);
});

test('確認の段で通した commit を reviewed-bases.json に足す（40 桁だけ・同じ commit は足さない）', () => {
	const text = '{\n\t"$comment": "x",\n\t"entries": [\n\t\t{\n\t\t\t"flavor": "a",\n\t\t\t"commit": "' + '1'.repeat(40) + '",\n\t\t\t"date": "2026-12-20",\n\t\t\t"reason": "r"\n\t\t}\n\t]\n}\n';
	const op = opForReviewed({ flavor: 'ltn', commit: 'f'.repeat(40), reason: '読んだ', date: '2026-12-25' });
	const once = applyOpToText(text, op);
	assert.equal(once.changed, true);
	assert.deepEqual(JSON.parse(once.text).entries.at(-1), { flavor: 'ltn', commit: 'f'.repeat(40), date: '2026-12-25', reason: '読んだ' });
	assert.equal(applyOpToText(once.text, op).changed, false);
	assert.throws(() => opForReviewed({ flavor: 'x', commit: 'abc', reason: 'r' }));
});

test('2027-01-01 azkey: base がタグの variant の base を新しいタグに替える（その行だけ書き換える。何度当ててもよい。見送りでは戻さない）', () => {
	const text = read(FLAVORS);
	const from = JSON.parse(text).flavors.find((f) => f.flavor === 'azkey').base;
	const to = `${from}-test`; // 実物の版と重ならない値（azkey が実際にその版になってもテストが変わらない）
	const op = opForBaseChange({ flavor: 'azkey', from, to });
	const once = applyOpToText(text, op);
	assert.equal(once.changed, true);
	const after = JSON.parse(once.text).flavors;
	assert.equal(after.find((f) => f.flavor === 'azkey').base, to);
	assert.deepEqual(after.filter((f) => f.flavor !== 'azkey'), JSON.parse(text).flavors.filter((f) => f.flavor !== 'azkey'), 'ほかの variant は変えない');
	assert.equal(once.text, text.replace(`"base": "${from}"`, `"base": "${to}"`), '書き方（インデント・notes）はそのまま');
	assert.equal(applyOpToText(once.text, op).changed, false, 'もう替わっていれば何もしない');
	// 別の手で別のタグに替えられていたら上書きしない
	assert.equal(applyOpToText(text.replace(`"base": "${from}"`, '"base": "another-tag"'), op).changed, false);
	// 配信の段で見送っても戻さない（fork の base-<flavor> はもう新しいタグ）
	assert.deepEqual(revertOpsFor([op], ['azkey']), []);
});
