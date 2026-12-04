// サーバーの欄の下見（src/shell/server-preview.js）の判定を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayHost, metaRequiresCaptcha, parseServerInput, probeServer } from '../../src/shell/server-preview.js';

const META = (over = {}) => ({ version: '2026.11.1', name: 'テスト鯖', iconUrl: null, uri: 'https://example.social', ...over });

// URL ごとの応答を返す偽の通信。値が関数なら呼び、Error なら投げる
function fakeRequest(table) {
	const calls = [];
	const request = async ({ url }) => {
		calls.push(url);
		const entry = table[url];
		if (entry === undefined) throw new TypeError('Failed to fetch');
		if (entry instanceof Error) throw entry;
		return { status: 200, url, redirected: false, ...entry };
	};
	return { request, calls };
}

test('parseServerInput: 空・URL・アカウントの書き方を見分ける', () => {
	assert.deepEqual(parseServerInput('  '), { kind: 'empty' });
	assert.deepEqual(parseServerInput('misskey.io'), { kind: 'url', text: 'misskey.io' });
	assert.deepEqual(parseServerInput('https://misskey.io/'), { kind: 'url', text: 'https://misskey.io/' });
	assert.deepEqual(parseServerInput('@ririca@Misskey.io'), { kind: 'account', username: 'ririca', host: 'misskey.io' });
	assert.deepEqual(parseServerInput('ririca@misskey.io'), { kind: 'account', username: 'ririca', host: 'misskey.io' });
});

test('displayHost: https はホストだけ、http は origin のまま', () => {
	assert.equal(displayHost('https://misskey.io'), 'misskey.io');
	assert.equal(displayHost('http://dev1.localhost:3080'), 'http://dev1.localhost:3080');
});

test('そのまま使えるサーバーは ok で名前とアイコンを返す', async () => {
	const { request } = fakeRequest({
		'https://example.social/api/meta': { body: JSON.stringify(META({ iconUrl: '/files/icon.png' })) },
	});
	const r = await probeServer('https://example.social', request);
	assert.equal(r.state, 'ok');
	assert.equal(r.server.name, 'テスト鯖');
	assert.equal(r.server.iconUrl, 'https://example.social/files/icon.png');
	assert.equal(r.server.fallbackIconUrl, 'https://example.social/favicon.ico');
});

test('ネイティブで転送の行き先が分かる（gamelore.fun 型: パスが落ちてトップの HTML が返る）', async () => {
	const { request, calls } = fakeRequest({
		'https://gamelore.fun/api/meta': { url: 'https://misskey.gamelore.fun/', redirected: true, body: '<!DOCTYPE html><html>' },
		'https://misskey.gamelore.fun/api/meta': { body: META({ name: 'ゲームすきー', uri: 'https://misskey.gamelore.fun' }) },
	});
	const r = await probeServer('https://gamelore.fun', request);
	assert.equal(r.state, 'moved');
	assert.equal(r.via, 'redirect');
	assert.equal(r.to, 'https://misskey.gamelore.fun');
	assert.equal(r.server.name, 'ゲームすきー');
	assert.deepEqual(calls, ['https://gamelore.fun/api/meta', 'https://misskey.gamelore.fun/api/meta']);
});

test('転送がパスを保って meta を返したら、問い合わせ直さずに使う', async () => {
	const { request, calls } = fakeRequest({
		'https://old.example/api/meta': { url: 'https://new.example/api/meta', redirected: true, body: META({ uri: 'https://new.example' }) },
	});
	const r = await probeServer('https://old.example', request);
	assert.equal(r.state, 'moved');
	assert.equal(r.to, 'https://new.example');
	assert.equal(calls.length, 1);
});

test('Web で CORS のため読めないときは blocked（つながらないときと見分けられない）', async () => {
	const request = async () => {
		const error = new Error('Failed to fetch');
		error.webBlocked = true;
		throw error;
	};
	const r = await probeServer('https://gamelore.fun', request);
	assert.deepEqual(r, { state: 'blocked', from: 'https://gamelore.fun' });
});

test('転送が無くても meta の uri が違えば正式な URL として知らせる（開発ホストは除く）', async () => {
	const { request } = fakeRequest({
		'https://alias.example/api/meta': { body: META({ uri: 'https://real.example' }) },
		'https://real.example/api/meta': { body: META({ name: '本物', uri: 'https://real.example' }) },
		'http://dev1.localhost:3080/api/meta': { body: META({ uri: 'http://localhost:3000' }) },
	});
	const r = await probeServer('https://alias.example', request);
	assert.equal(r.state, 'moved');
	assert.equal(r.via, 'uri');
	assert.equal(r.to, 'https://real.example');
	assert.equal(r.server.name, '本物');
	const local = await probeServer('http://dev1.localhost:3080', request, { isLocalOrigin: () => true });
	assert.equal(local.state, 'ok');
});

test('Misskey でない・つながらない・応答なし', async () => {
	const timeout = new Error('signal timed out');
	timeout.name = 'TimeoutError';
	const { request } = fakeRequest({
		'https://example.com/api/meta': { status: 405, body: '' },
		'https://html.example/api/meta': { body: '<html></html>' },
		'https://slow.example/api/meta': timeout,
	});
	assert.equal((await probeServer('https://example.com', request)).state, 'not-misskey');
	assert.equal((await probeServer('https://html.example', request)).state, 'not-misskey');
	assert.equal((await probeServer('https://slow.example', request)).state, 'timeout');
	assert.equal((await probeServer('https://nowhere.invalid', request)).state, 'unreachable');
});

test('metaRequiresCaptcha: captcha のどれか 1 つでも有効なら true', () => {
	assert.equal(metaRequiresCaptcha({ enableTurnstile: true }), true);
	assert.equal(metaRequiresCaptcha({ enableHcaptcha: false, enableRecaptcha: true }), true);
	assert.equal(metaRequiresCaptcha({ enableMcaptcha: true }), true);
	assert.equal(metaRequiresCaptcha({ enableTestcaptcha: true }), true);
	assert.equal(metaRequiresCaptcha({ enableTurnstile: false, enableHcaptcha: false }), false);
	assert.equal(metaRequiresCaptcha({}), false);
	assert.equal(metaRequiresCaptcha(null), false);
});

test('下見の結果に captcha の有無が載る（ok と moved の行き先）', async () => {
	const { request } = fakeRequest({
		'https://example.social/api/meta': { body: JSON.stringify(META({ enableTurnstile: true })) },
		'https://plain.example/api/meta': { body: JSON.stringify(META({ uri: 'https://plain.example' })) },
	});
	assert.equal((await probeServer('https://example.social', request)).server.captcha, true);
	assert.equal((await probeServer('https://plain.example', request)).server.captcha, false);
});
