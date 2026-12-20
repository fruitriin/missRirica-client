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

test('ネイティブでは取れたのに画面（WebView）からは取れないサーバーは noCors（アプリの画面からは使えない）', async () => {
	const { request } = fakeRequest({
		'https://seiran.example/api/meta': { body: JSON.stringify(META({ uri: 'https://seiran.example' })), corsBlocked: true },
		'https://misskey.example/api/meta': { body: JSON.stringify(META({ uri: 'https://misskey.example' })), corsBlocked: false },
		// Web の fetch（corsBlocked を返さない）では判定しない
		'https://web.example/api/meta': { body: JSON.stringify(META({ uri: 'https://web.example' })) },
	});
	const blocked = await probeServer('https://seiran.example', request);
	assert.equal(blocked.state, 'ok');
	assert.equal(blocked.noCors, true);
	assert.equal((await probeServer('https://misskey.example', request)).noCors, undefined);
	assert.equal((await probeServer('https://web.example', request)).noCors, undefined);
});


test('isOldMiauthServer: 2023.12 より前（Misskey 13 系など）を見分け、版の下見に入れる', async () => {
	const { isOldMiauthServer, summarizeMeta } = await import('../../src/shell/server-preview.js');
	assert.equal(isOldMiauthServer('13.14.2'), true);
	assert.equal(isOldMiauthServer('12.119.2'), true);
	assert.equal(isOldMiauthServer('2023.11.1'), true);
	assert.equal(isOldMiauthServer('2023.12.0'), false);
	assert.equal(isOldMiauthServer('2026.11.1-io.3r'), false);
	assert.equal(isOldMiauthServer('2024.11.0'), false);
	assert.equal(isOldMiauthServer('unknown'), false);
	assert.equal(isOldMiauthServer(null), false);
	assert.equal(summarizeMeta(META({ version: '13.14.2' }), 'https://x.example').version, '13.14.2');
});

test('isOldMiauthServer: CherryPick（4.17.0）は basedMisskeyVersion で判定し、Misskey 13 系とみなさない（2026-12-17）', async () => {
	const { isOldMiauthServer, summarizeMeta } = await import('../../src/shell/server-preview.js');
	assert.equal(isOldMiauthServer('4.17.0', '2025.10.2'), false);
	assert.equal(isOldMiauthServer('4.6.0', '2023.11.0'), true);
	assert.equal(isOldMiauthServer('2026.11.0-hata.14.0', '2026.11.0'), false);
	// basedMisskeyVersion が無い・読めなければ、これまでどおり版で判定する
	assert.equal(isOldMiauthServer('13.14.2', null), true);
	assert.equal(isOldMiauthServer('13.14.2', 'garbage'), true);
	assert.equal(isOldMiauthServer('2026.11.1', undefined), false);
	// basedMisskeyVersion が無い CherryPick 4.x は判定できないので案内しない
	assert.equal(isOldMiauthServer('4.17.0'), false);
	assert.equal(isOldMiauthServer('4.17.0', 'garbage'), false);
	const summary = summarizeMeta(META({ version: '4.17.0', basedMisskeyVersion: '2025.10.2' }), 'https://x.example');
	assert.equal(summary.basedMisskeyVersion, '2025.10.2');
	assert.equal(summarizeMeta(META({ version: '2026.11.1' }), 'https://x.example').basedMisskeyVersion, null);
});

function nativeWin(webFetch) {
	const calls = [];
	return {
		calls,
		win: {
			fetch: webFetch,
			Capacitor: {
				getPlatform: () => 'ios',
				// iOS の CapacitorHttp の応答からは Access-Control-Allow-Origin が見えない（2026-12-07、にじみすで誤った案内）
				Plugins: { CapacitorHttp: { request: async (req) => { calls.push(req); return { status: 200, url: req.url, data: '{}', headers: {} }; } } },
			},
		},
	};
}

test('ネイティブの下見は Origin を付けずに問い合わせ、画面の fetch で取れれば corsBlocked は false', async () => {
	const { createRequest } = await import('../../src/shell/server-preview.js');
	const { calls, win } = nativeWin(async () => ({ ok: true, status: 200 }));
	const res = await createRequest(win)({ url: 'https://a.example/api/meta', timeoutMs: 1000 });
	assert.equal(calls[0].headers.Origin, undefined);
	assert.equal(res.corsBlocked, false);
});

test('画面の fetch が TypeError なら corsBlocked、時間切れは数えない', async () => {
	const { createRequest } = await import('../../src/shell/server-preview.js');
	const blocked = nativeWin(async () => { throw new TypeError('Load failed'); });
	assert.equal((await createRequest(blocked.win)({ url: 'https://s.example/api/meta', timeoutMs: 1000 })).corsBlocked, true);
	const slow = nativeWin(async () => { const e = new Error('signal timed out'); e.name = 'TimeoutError'; throw e; });
	assert.equal((await createRequest(slow.win)({ url: 'https://s.example/api/meta', timeoutMs: 1000 })).corsBlocked, false);
});


test('2026-12-20: 古い /api/signin のサーバー（signin-flow の前の Misskey・Calckey 系）を見分ける（Plan 0018）', async () => {
	const { isBeforeSigninFlow, metaUsesLegacySignin, summarizeMeta } = await import('../../src/shell/server-preview.js');
	assert.equal(isBeforeSigninFlow('2024.9.0'), true);
	assert.equal(isBeforeSigninFlow('2024.10.0'), false);
	assert.equal(isBeforeSigninFlow('2026.11.1-io.3a'), false);
	assert.equal(isBeforeSigninFlow('13.14.2'), true);
	assert.equal(isBeforeSigninFlow('2023.12.2'), true);
	// CherryPick は basedMisskeyVersion で見る。読めなければ false
	assert.equal(isBeforeSigninFlow('4.17.0', '2025.10.2'), false);
	assert.equal(isBeforeSigninFlow('4.11.0', '2024.5.0'), true);
	assert.equal(isBeforeSigninFlow('4.17.0'), false);
	assert.equal(isBeforeSigninFlow(null), false);
	// mkkey.net（Cluckey）: 版は日付の形で Misskey 2026.12 と紛れるが、Calckey のリポジトリで見分ける
	const mkkey = META({ version: '2026.12.19+350c8c', repositoryUrl: 'https://codeberg.org/calckey/calckey', enableRecaptcha: true });
	assert.equal(metaUsesLegacySignin(mkkey), true);
	const summary = summarizeMeta(mkkey, 'https://mkkey.net');
	assert.equal(summary.captcha, true);
	assert.equal(summary.legacySignin, true);
	assert.equal(metaUsesLegacySignin(META({ version: '2026.1.5+0a1b2c', repositoryUrl: 'https://github.com/emtkmkk/mkkey' })), true);
	assert.equal(metaUsesLegacySignin(META({ version: '2026.11.1', repositoryUrl: 'https://github.com/misskey-dev/misskey' })), false);
	assert.equal(metaUsesLegacySignin(META({ version: '2026.11.1', repositoryUrl: 'https://github.com/emtkmkk/mkkey-fork' })), false);
});
