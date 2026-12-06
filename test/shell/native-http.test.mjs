// シェルの JSON の POST（src/shell/native-http.js）の経路を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShellRequestError, parseJsonData, postJson } from '../../src/shell/native-http.js';

function fakeCapacitor(platform, request) {
	return { getPlatform: () => platform, Plugins: { CapacitorHttp: { request } } };
}

test('ネイティブでは CapacitorHttp で送り、User-Agent を足す（fetch は使わない）', async () => {
	const calls = [];
	const capacitor = fakeCapacitor('android', async (req) => {
		calls.push(req);
		return { status: 200, data: { id: 'u1', username: 'a' } };
	});
	const res = await postJson({ url: 'https://misskey.io/api/i', body: { i: 't' } }, {
		capacitor,
		fetch: () => assert.fail('fetch は呼ばない'),
		userAgentHeader: async () => ({ 'User-Agent': 'MissRirica/2.0.2 (Android 14; Capacitor)' }),
	});
	assert.deepEqual(res, { status: 200, json: { id: 'u1', username: 'a' } });
	assert.equal(calls[0].method, 'POST');
	assert.deepEqual(calls[0].data, { i: 't' });
	assert.equal(calls[0].headers['User-Agent'], 'MissRirica/2.0.2 (Android 14; Capacitor)');
	assert.equal(calls[0].headers['Content-Type'], 'application/json');
});

test('ネイティブの応答が JSON でない文字列なら json は null', async () => {
	const capacitor = fakeCapacitor('ios', async () => ({ status: 502, data: '<html>bad gateway</html>' }));
	assert.deepEqual(await postJson({ url: 'https://x.test/api/meta', body: {} }, { capacitor }), { status: 502, json: null });
	assert.deepEqual(parseJsonData('{"ok":true}'), { ok: true });
});

test('Web では fetch で送る', async () => {
	const calls = [];
	const res = await postJson({ url: 'https://x.test/api/meta', body: { detail: false } }, {
		capacitor: fakeCapacitor('web', () => assert.fail('CapacitorHttp は呼ばない')),
		fetch: async (url, init) => {
			calls.push({ url, init });
			return { status: 200, json: async () => ({ version: '2026.11.1' }) };
		},
	});
	assert.deepEqual(res, { status: 200, json: { version: '2026.11.1' } });
	assert.equal(calls[0].init.body, '{"detail":false}');
});

test('通信の失敗は、どの通信が失敗したかを文言に含める', async () => {
	const failing = { fetch: async () => { throw new TypeError('Failed to fetch'); } };
	await assert.rejects(postJson({ url: 'https://misskey.io/api/i', body: {}, label: 'アカウントの確認（/api/i）' }, failing), (error) => {
		assert.ok(error instanceof ShellRequestError);
		assert.match(error.message, /misskey\.io の 「アカウントの確認（\/api\/i）」に接続できませんでした/);
		assert.match(error.message, /Failed to fetch/);
		return true;
	});
	const capacitor = fakeCapacitor('android', async () => { throw new Error('timeout'); });
	await assert.rejects(postJson({ url: 'https://misskey.io/api/miauth/s/check', body: {} }, { capacitor }), /「\/api\/miauth\/s\/check」に接続できませんでした/);
});

test('通信の失敗の診断: Cloudflare のチャレンジと CORS の有無を 1 行にする', async () => {
	const { describeProbeResponse } = await import('../../src/shell/native-http.js');
	assert.equal(
		describeProbeResponse('misskey.io', { status: 403, headers: { Server: 'cloudflare', 'cf-mitigated': 'challenge', 'Content-Type': 'text/html; charset=UTF-8' }, data: '<!DOCTYPE html>\n<html><head><title>Just a moment...</title>' }),
		'診断 misskey.io（ネイティブ）→ 403 server=cloudflare cf-mitigated=challenge acao=- type=text/html 本文=<!DOCTYPE html> <html><head><title>Just a moment...</title>',
	);
	assert.equal(
		describeProbeResponse('misskey.io', { status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, data: { name: 'x' } }),
		'診断 misskey.io（ネイティブ）→ 200 server=- cf-mitigated=- acao=* type=application/json',
	);
	assert.equal(describeProbeResponse('a.example', null), '診断 a.example（ネイティブ）→ ? server=- cf-mitigated=- acao=- type=-');
});

test('asFetchNetworkError: ネイティブの失敗を fetch と同じ通信失敗（TypeError: Load failed (host)）にする', async () => {
	const { asFetchNetworkError } = await import('../../src/shell/native-http.js');
	const { isNetworkFetchError } = await import('../../src/shell/boot-network.js');
	const native = new Error('The Internet connection appears to be offline.');
	const wrapped = asFetchNetworkError(native, 'https://misskey.io/notes/abc.json');
	assert.equal(wrapped.name, 'TypeError');
	assert.equal(wrapped.message, 'Load failed (misskey.io)');
	assert.equal(wrapped.cause, native);
	assert.equal(isNetworkFetchError(wrapped), true);
	assert.equal(asFetchNetworkError(native, 'not a url').message, 'Load failed');
});

test('nativeGetFailure: URL プレビューの失敗は 504 の応答、io の /notes/<id>.json は通信の失敗を投げる', async () => {
	const { nativeGetFailure } = await import('../../src/shell/native-http.js');
	const native = new Error('The Internet connection appears to be offline.');
	const res = nativeGetFailure('summaly', native, 'https://misskey.io/url?url=https%3A%2F%2Fexample.com');
	assert.equal(res.status, 504);
	assert.equal(res.ok, false);
	assert.throws(() => nativeGetFailure('note-json', native, 'https://misskey.io/notes/abc.json'), (error) => {
		assert.equal(error.name, 'TypeError');
		assert.equal(error.message, 'Load failed (misskey.io)');
		return true;
	});
});
