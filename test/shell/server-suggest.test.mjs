// サーバーの欄の候補（src/shell/server-suggest.js）の並びを確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	RANK_CONTAINS,
	RANK_EXACT,
	RANK_HOST_PREFIX,
	RANK_LABEL_PREFIX,
	RANK_NAME_PREFIX,
	formatUsers,
	rankServer,
	suggestQueryOf,
	suggestServers,
} from '../../src/shell/server-suggest.js';

const SERVERS = [
	{ h: 'misskey.io', n: 'Misskey.io', u: 746730 },
	{ h: 'misskey.design', n: '一次創作 misskey.design', u: 38581 },
	{ h: 'nijimiss.moe', n: 'にじみす.moe', u: 36146 },
	{ h: 'misskey.gamelore.fun', n: 'ゲームすきー', u: 4003 },
	{ h: 'misskey.systems', n: 'みすてむず いず みすきーしすてむず', u: 2151 },
	{ h: 'io.example.net', n: 'Example', u: 10 },
	{ h: 'radio.example', n: 'ラジオ', u: 5000 },
	{ h: 'niji.example', n: 'Niji', u: 1 },
];
const hosts = (list) => list.map((s) => s.host);

test('suggestQueryOf: スキーム・末尾のスラッシュ・パスを外し、小文字にする', () => {
	assert.deepEqual(suggestQueryOf('https://Misskey.IO/'), { query: 'misskey.io', username: null });
	assert.deepEqual(suggestQueryOf('  misskey.io/notes/abc  '), { query: 'misskey.io', username: null });
	assert.deepEqual(suggestQueryOf('https:/'), { query: '', username: null });
	assert.deepEqual(suggestQueryOf(''), { query: '', username: null });
	assert.deepEqual(suggestQueryOf(undefined), { query: '', username: null });
});

test('suggestQueryOf: @user@host・user@host はホストの部分で引き、ユーザー名を返す', () => {
	assert.deepEqual(suggestQueryOf('@Ririca@misskey.sys'), { query: 'misskey.sys', username: 'Ririca' });
	assert.deepEqual(suggestQueryOf('ririca@nijimiss'), { query: 'nijimiss', username: 'ririca' });
	// ホストの部分がまだ無いときは出さない
	assert.deepEqual(suggestQueryOf('@ririca@'), { query: '', username: 'ririca' });
	// 先頭の @ だけならユーザー名なし
	assert.deepEqual(suggestQueryOf('@misskey'), { query: 'misskey', username: null });
});

test('suggestQueryOf: 全角の英数字は半角として扱う', () => {
	assert.equal(suggestQueryOf('ＭＩＳＳＫＥＹ').query, 'misskey');
});

test('rankServer: 5 つの順位', () => {
	const io = SERVERS[0];
	assert.equal(rankServer(io, 'misskey.io'), RANK_EXACT);
	assert.equal(rankServer(io, 'misskey.'), RANK_HOST_PREFIX);
	assert.equal(rankServer(io, 'io'), RANK_LABEL_PREFIX);
	assert.equal(rankServer(SERVERS[3], 'gamelore'), RANK_LABEL_PREFIX);
	assert.equal(rankServer(SERVERS[3], 'gamelore.f'), RANK_LABEL_PREFIX);
	assert.equal(rankServer(SERVERS[2], 'にじ'), RANK_NAME_PREFIX);
	assert.equal(rankServer(SERVERS[4], 'いず'), RANK_CONTAINS);
	assert.equal(rankServer(io, 'sskey'), RANK_CONTAINS);
	assert.equal(rankServer(io, 'zzz'), null);
	assert.equal(rankServer(io, ''), null);
});

test('rankServer: 名前は大文字小文字を区別しない', () => {
	assert.equal(rankServer({ h: 'a.example', n: 'Niji Server' }, 'niji'), RANK_NAME_PREFIX);
});

test('suggestServers: 空の入力では出さない', () => {
	assert.deepEqual(suggestServers('', SERVERS), []);
	assert.deepEqual(suggestServers('   ', SERVERS), []);
	assert.deepEqual(suggestServers('https://', SERVERS), []);
});

test('suggestServers: 完全一致 → ホストの先頭 → ラベルの先頭 → 名前の先頭 → 途中の順', () => {
	// io: misskey.io（ラベル）・io.example.net（ホストの先頭）・radio.example（途中）
	assert.deepEqual(hosts(suggestServers('io', SERVERS)), ['io.example.net', 'misskey.io', 'radio.example']);
	// niji: nijimiss.moe と niji.example はどちらもホストの先頭 → ユーザー数の多い順
	assert.deepEqual(hosts(suggestServers('niji', SERVERS)), ['nijimiss.moe', 'niji.example']);
	// misskey.io は完全一致が先頭
	assert.equal(suggestServers('misskey.io', SERVERS)[0].host, 'misskey.io');
});

test('suggestServers: 同じ順位の中はユーザー数の多い順', () => {
	assert.deepEqual(hosts(suggestServers('misskey.', SERVERS)), [
		'misskey.io', 'misskey.design', 'misskey.gamelore.fun', 'misskey.systems',
	]);
});

test('suggestServers: 名前の先頭で引ける（日本語）', () => {
	const list = suggestServers('にじ', SERVERS);
	assert.equal(list[0].host, 'nijimiss.moe');
	assert.equal(list[0].name, 'にじみす.moe');
	assert.equal(list[0].rank, RANK_NAME_PREFIX);
	assert.equal(suggestServers('ゲーム', SERVERS)[0].host, 'misskey.gamelore.fun');
});

test('suggestServers: 台帳のサーバーは一致すれば最上位に出す', () => {
	const list = suggestServers('misskey', SERVERS, { known: [{ h: 'misskey.systems' }] });
	assert.equal(list[0].host, 'misskey.systems');
	assert.equal(list[0].known, true);
	assert.equal(list[0].name, 'みすてむず いず みすきーしすてむず');
	assert.equal(list[1].host, 'misskey.io');
	assert.equal(list[1].known, false);
	// 一致しない台帳のサーバーは出さない
	assert.equal(suggestServers('niji', SERVERS, { known: [{ h: 'misskey.systems' }] }).some((s) => s.known), false);
});

test('suggestServers: 一覧に無い台帳のサーバー（開発用など）も候補にする', () => {
	const list = suggestServers('dev1', SERVERS, { known: [{ h: 'dev1.localhost:3080' }] });
	assert.deepEqual(list, [{ host: 'dev1.localhost:3080', name: 'dev1.localhost:3080', users: null, known: true, rank: RANK_HOST_PREFIX }]);
});

test('suggestServers: @user@host 形式ではホストの部分で引く', () => {
	assert.equal(suggestServers('@ririca@misskey.sys', SERVERS)[0].host, 'misskey.systems');
});

test('suggestServers: 件数は既定で 8 件まで、limit で変えられる', () => {
	const many = Array.from({ length: 20 }, (_, i) => ({ h: `s${i}.example`, n: `S${i}`, u: i }));
	assert.equal(suggestServers('s', many).length, 8);
	assert.equal(suggestServers('s', many, { limit: 3 }).length, 3);
	// ホストの先頭が一致するものはユーザー数の多い順
	assert.deepEqual(hosts(suggestServers('s', many, { limit: 3 })), ['s19.example', 's18.example', 's17.example']);
});

test('suggestServers: 同じホストを二重に出さない（大文字小文字の違いも）', () => {
	const list = suggestServers('misskey.io', [...SERVERS, { h: 'Misskey.IO', n: 'dup', u: 1 }], { known: [{ h: 'MISSKEY.io' }] });
	assert.equal(list.filter((s) => s.host.toLowerCase() === 'misskey.io').length, 1);
});

test('formatUsers', () => {
	assert.equal(formatUsers(746730), '74.7 万人');
	assert.equal(formatUsers(38581), '3.9 万人');
	assert.equal(formatUsers(4003), '4,003 人');
	assert.equal(formatUsers(0), '0 人');
	assert.equal(formatUsers(null), '');
	assert.equal(formatUsers(1_234_567), '123 万人');
});

test('同梱の一覧（src/shell/data/server-list.json）の形', () => {
	const data = JSON.parse(readFileSync(fileURLToPath(import.meta.resolve('../../src/shell/data/server-list.json')), 'utf-8'));
	assert.equal(typeof data.fetchedAt, 'string');
	assert.ok(Array.isArray(data.servers) && data.servers.length > 0);
	assert.equal(data.count, data.servers.length);
	for (const s of data.servers) {
		assert.deepEqual(Object.keys(s).sort(), ['h', 'n', 'u', 'v']);
		assert.match(s.h, /^[a-z0-9.-]+(:\d+)?$/);
		assert.equal(typeof s.n, 'string');
		assert.equal(s.n, s.n.trim());
		assert.doesNotMatch(s.n, /<[^>]*>/);
		assert.ok(Number.isInteger(s.u) && s.u >= 0);
	}
	// ユーザー数の多い順
	for (let i = 1; i < data.servers.length; i++) assert.ok(data.servers[i - 1].u >= data.servers[i].u);
	// 実際の一覧でも並びが成り立つ
	assert.equal(suggestServers('misskey.io', data.servers)[0].host, 'misskey.io');
	assert.ok(suggestServers('gamelore', data.servers).some((s) => s.host === 'misskey.gamelore.fun'));
});
