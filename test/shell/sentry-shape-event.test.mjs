// beforeSend の種類分け・まとめ方・題名・タグ（src/shell-sentry/shape-event.js）を、実際の issue の形で通しで確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSeenSet } from '../../src/shell-sentry/misskey-api-error.js';
import { shapeEvent } from '../../src/shell-sentry/shape-event.js';

const VISIBLE = { online: true, visibilityState: 'visible', msSinceForeground: 60_000 };
const env = (extra = {}) => ({ seenApiErrors: createSeenSet(), foreground: VISIBLE, pathname: '/', ...extra });
const frame = (filename, fn = null, in_app = true) => ({ filename, function: fn, in_app });
const TAGS = { variant: 'mistems', server_host: 'misskey.systems' };

function rejection(type, value, frames, { synthetic = false } = {}) {
	const mechanism = { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false, ...(synthetic ? { synthetic: true } : {}) };
	return { environment: 'android', level: 'error', tags: { ...TAGS }, exception: { values: [{ type, value, mechanism, stacktrace: { frames } }] } };
}

test('通信の失敗（MISSRIRICA-2Q の形）: [通信]・warning・ホストと variant でまとめ、culprit は Misskey のコード', () => {
	const event = rejection('TypeError', 'Failed to fetch (misskey.systems)', [
		frame('app:///vite/mistems/ja-JP/a.js', 'misskeyApi', false),
		frame('app:///launcher.js', 'window.fetch'),
		frame('app:///sentry.js', null),
		frame('app:///launcher.js', 'window.fetch'),
	]);
	const out = shapeEvent(event, { originalException: new TypeError('Failed to fetch (misskey.systems)') }, env({ pathname: '/notes/9xyz1abc2d' }));
	const ex = out.exception.values[0];
	assert.equal(ex.type, '[通信] TypeError');
	assert.equal(out.level, 'warning');
	assert.deepEqual(out.fingerprint, ['network', 'misskey.systems', 'mistems']);
	assert.deepEqual(ex.stacktrace.frames.map((f) => f.in_app), [true, false, false, false]);
	assert.equal(out.tags.kind, 'network');
	assert.equal(out.tags.network_host, 'misskey.systems');
	assert.equal(out.tags.screen, '/notes/:id');
	// 出どころは Misskey の画面（2026-12-20、Plan 0015）。breadcrumb が無いので失敗した API は unknown
	assert.equal(out.tags.layer, 'frontend');
	assert.equal(out.tags.network_endpoint, 'unknown');
});

test('通信の失敗: オフライン・裏・前面に戻った直後は送らない', () => {
	const make = () => rejection('TypeError', 'Load failed (misskey.io)', []);
	const hint = { originalException: new TypeError('Load failed (misskey.io)') };
	assert.equal(shapeEvent(make(), hint, env({ foreground: { online: false, visibilityState: 'visible' } })), null);
	assert.equal(shapeEvent(make(), hint, env({ foreground: { online: true, visibilityState: 'hidden' } })), null);
	assert.equal(shapeEvent(make(), hint, env({ foreground: { online: true, visibilityState: 'visible', msSinceForeground: 800 } })), null);
	assert.notEqual(shapeEvent(make(), hint, env()), null);
});

test('Misskey の API のエラー（MISSRIRICA-2G の形。NOT_REACTED は 2026-12-16 から送らないので NO_SUCH_NOTE で試す）: [API] を付け、2 回目は送らない', () => {
	const reason = { code: 'NO_SUCH_NOTE', id: 'x', kind: 'client', message: 'No such note.' };
	const e = env();
	const make = () => rejection('Error', 'Object captured as promise rejection with keys: code, id, kind, message',
		[frame('app:///sentry.js', null, false), frame('app:///sentry.js', 'le', false)], { synthetic: true });
	const out = shapeEvent(make(), { originalException: reason }, e);
	assert.equal(out.exception.values[0].type, '[API] MisskeyApiError');
	assert.equal(out.exception.values[0].value, 'Misskey API エラー NO_SUCH_NOTE: No such note.');
	assert.deepEqual(out.fingerprint, ['misskey-api-error', 'NO_SUCH_NOTE']);
	assert.equal(out.tags.kind, 'api');
	assert.equal(shapeEvent(make(), { originalException: reason }, e), null);
});

test('NOT_REACTED（MISSRIRICA-2G）と ap/show の REQUEST_FAILED（MISSRIRICA-6W）は送らない', () => {
	const make = () => rejection('Error', 'Object captured as promise rejection with keys: code, id, kind, message',
		[frame('app:///sentry.js', null, false)], { synthetic: true });
	const notReacted = { code: 'NOT_REACTED', id: 'x', kind: 'client', message: 'You are not reacting to that note.' };
	assert.equal(shapeEvent(make(), { originalException: notReacted }, env()), null);
	const failed = { code: 'REQUEST_FAILED', id: 'y', kind: 'client', message: 'Request failed.' };
	const withCrumb = (url) => ({ ...make(), breadcrumbs: [{ category: 'fetch', data: { method: 'POST', url, status_code: 400 } }] });
	assert.equal(shapeEvent(withCrumb('https://misskey.systems/api/ap/show'), { originalException: failed }, env()), null);
	assert.notEqual(shapeEvent(withCrumb('https://misskey.systems/api/notes/create'), { originalException: failed }, env()), null);
});

test('消えたノートへのリアクションの NO_SUCH_NOTE（MISSRIRICA-4Y）は送らず、notes/show の NO_SUCH_NOTE は送る', () => {
	const make = (url) => ({
		...rejection('Error', 'Object captured as promise rejection with keys: code, id, kind, message', [frame('app:///sentry.js', null, false)], { synthetic: true }),
		breadcrumbs: [{ category: 'fetch', data: { method: 'POST', url, status_code: 400 } }],
	});
	const noSuchNote = { code: 'NO_SUCH_NOTE', id: 'x', kind: 'client', message: 'No such note.' };
	for (const path of ['/api/notes/reactions/create', '/api/notes/reactions/delete', '/api/notes/reactions']) {
		assert.equal(shapeEvent(make(`https://misskey.systems${path}`), { originalException: noSuchNote }, env()), null, path);
	}
	const shown = shapeEvent(make('https://misskey.systems/api/notes/show'), { originalException: noSuchNote }, env());
	assert.notEqual(shown, null);
	assert.equal(shown.tags.kind, 'api');
	// tempura の MisskeyApiError（Error を継承した形。endpoint を持つ）でも同じ
	const tempura = Object.assign(new Error('No such note.'), { name: 'NO_SUCH_NOTE', code: 'NO_SUCH_NOTE', id: 'x', kind: 'client', endpoint: 'notes/reactions/create' });
	const tempuraEvent = rejection('NO_SUCH_NOTE', 'No such note.', [frame('app:///vite/tempura/ja-JP/a.js', 'misskeyApi')]);
	assert.equal(shapeEvent(tempuraEvent, { originalException: tempura }, env()), null);
	const tempuraShow = Object.assign(new Error('No such note.'), { ...tempura, endpoint: 'notes/show' });
	assert.notEqual(shapeEvent(rejection('NO_SUCH_NOTE', 'No such note.', [frame('app:///vite/tempura/ja-JP/a.js', 'misskeyApi')]), { originalException: tempuraShow }, env()), null);
});

test('Error でない値: [画面のエラー] Error でない値・型とキーと variant の題名', () => {
	const event = rejection('Error', 'Object captured as promise rejection with keys: foo, token',
		[frame('app:///sentry.js', 'oe', false)], { synthetic: true });
	const out = shapeEvent(event, { originalException: { foo: 1, token: 'secret' } }, env({ pathname: '/@alice' }));
	const ex = out.exception.values[0];
	assert.equal(`${ex.type}: ${ex.value}`, '[画面のエラー] Error でない値: オブジェクト（キー: foo, token）・mistems');
	assert.deepEqual(out.fingerprint, ['non-error', 'object:Object:foo,token', 'mistems']);
	assert.equal(out.tags.kind, 'screen');
	assert.equal(out.tags.screen, '/@:user');
	assert.equal(JSON.stringify(out).includes('secret'), false);
});

test('ふつうの画面のエラー（MISSRIRICA-24 の形）: 題名と fingerprint は変えず、kind と screen だけ付ける', () => {
	const event = rejection('TypeError', "Cannot read properties of undefined (reading 'filter')", [
		frame('app:///vite/mistems/ja-JP/c.js', null),
		frame('app:///vite/mistems/ja-JP/c.js', '_e'),
	]);
	const out = shapeEvent(event, { originalException: new TypeError('x') }, env({ pathname: '/chat/room/9xyz1abc2d' }));
	assert.equal(out.exception.values[0].type, 'TypeError');
	assert.equal(out.fingerprint, undefined);
	assert.equal(out.tags.kind, 'screen');
	assert.equal(out.tags.screen, '/chat/room/:id');
});

test('シェルで起きたエラーは kind: shell、プラグインの失敗は kind: native（題名はそのまま）', () => {
	const shell = rejection('TypeError', 'x is not a function', [frame('app:///launcher.js', 'bootApp')]);
	assert.equal(shapeEvent(shell, { originalException: new TypeError('x') }, env()).tags.kind, 'shell');
	class CapacitorException extends Error {}
	const native = rejection('Error', 'User cancelled photos app', [frame('app:///vite/io/a.js', 'pick')]);
	const out = shapeEvent(native, { originalException: new CapacitorException('User cancelled photos app') }, env({ capacitorException: CapacitorException }));
	assert.equal(out.tags.kind, 'native');
	assert.equal(out.exception.values[0].type, 'Error');
});

test('送る側でタグを付けた報告（起動・版の不一致・テスト）は題名の先頭に種類を付ける', () => {
	const boot = { message: 'frontend の起動に失敗（その他）: io', fingerprint: ['boot-error', 'other', 'io'], tags: { kind: 'boot-error', variant: 'io' } };
	assert.equal(shapeEvent(boot, { originalException: boot.message }, env()).message, '[起動] frontend の起動に失敗（その他）: io');
	const mismatch = { message: '同梱されていないサーバーのバージョン: 2026.12.0', fingerprint: ['version-mismatch', '2026.12.0'], tags: { kind: 'version-mismatch' } };
	assert.equal(shapeEvent(mismatch, { originalException: mismatch.message }, env()).message, '[版の不一致] 同梱されていないサーバーのバージョン: 2026.12.0');
	const testSend = rejection('Error', 'MissRirica: Sentry のテスト送信', [frame('app:///launcher.js', 'HTMLButtonElement.<anonymous>')]);
	testSend.level = 'info';
	testSend.fingerprint = ['test-send'];
	testSend.tags.kind = 'test';
	const out = shapeEvent(testSend, { originalException: new Error('MissRirica: Sentry のテスト送信') }, env({ pathname: '/settings/profile' }));
	assert.equal(`${out.exception.values[0].type}: ${out.exception.values[0].value}`, '[テスト] Error: MissRirica: Sentry のテスト送信');
	assert.equal(out.level, 'info');
	assert.deepEqual(out.fingerprint, ['test-send']);
	assert.equal(out.tags.kind, 'test');
	assert.equal(out.tags.screen, '/settings/:page');
});

test('開発の環境・AiScript のエラーは従来どおり送らない', () => {
	assert.equal(shapeEvent({ environment: 'web' }, {}, env()), null);
	assert.notEqual(shapeEvent({ environment: 'web', message: 'x' }, {}, env({ devOptIn: true })), null);
	const aiscript = Object.assign(new Error('x'), { info: {} });
	aiscript.name = 'Runtime';
	assert.equal(shapeEvent(rejection('Runtime', 'x', []), { originalException: aiscript }, env()), null);
});

test('Misskey の API のエラーのうち ALREADY_* は送らず、PERMISSION_DENIED は送る', () => {
	const make = () => rejection('Error', 'Object captured as promise rejection with keys: code, id, kind, message', [], { synthetic: true });
	const already = { code: 'ALREADY_CLIPPED', id: '734806c4-542c-463a-9311-15c512803965', kind: 'client', message: 'The note has already been clipped.' };
	assert.equal(shapeEvent(make(), { originalException: already }, env()), null);
	const denied = { code: 'PERMISSION_DENIED', id: '1370e5b7-d4eb-4566-bb1d-7748ee6a1838', kind: 'permission', message: 'Your app does not have the necessary permissions to use this endpoint.' };
	const out = shapeEvent(make(), { originalException: denied }, env());
	assert.deepEqual(out.fingerprint, ['misskey-api-error', 'PERMISSION_DENIED']);
});

test('起動から API がまだ 1 件も成功していない間の通信の失敗（MISSRIRICA-4Q の形）は送らず、成功のあと・起動の前は送る', () => {
	const make = () => {
		const event = rejection('TypeError', 'Load failed (nijimiss.moe)', [frame('app:///vite/nijimiss/a.js', 'Ce')]);
		event.tags = { ...event.tags, variant: 'nijimiss', server_host: 'nijimiss.moe', token_kind: 'miauth' };
		event.breadcrumbs = [{ category: 'fetch', data: { url: 'https://nijimiss.moe/api/i', method: 'POST' } }];
		return event;
	};
	const hint = { originalException: new TypeError('Load failed (nijimiss.moe)') };
	// 起動直後は前面に戻った時刻が無い（msSinceForeground: null）
	const fresh = { online: true, visibilityState: 'visible', msSinceForeground: null };
	assert.equal(shapeEvent(make(), hint, env({ foreground: fresh, apiState: { booting: true, apiSucceeded: false } })), null);
	const after = shapeEvent(make(), hint, env({ foreground: fresh, apiState: { booting: true, apiSucceeded: true } }));
	assert.deepEqual(after.fingerprint, ['network', 'nijimiss.moe', 'nijimiss']);
	assert.notEqual(shapeEvent(make(), hint, env({ foreground: fresh, apiState: { booting: false, apiSucceeded: false } })), null);
	assert.notEqual(shapeEvent(make(), hint, env({ foreground: fresh })), null);
});

test('API がまだ成功していなくても、起動エラーの報告と通信の失敗以外のエラーは送る', () => {
	const noApi = { apiState: { booting: true, apiSucceeded: false } };
	const boot = { level: 'error', environment: 'ios', message: '起動エラー', fingerprint: ['boot-error', 'network', 'nijimiss'], tags: { ...TAGS, kind: 'boot-error' } };
	assert.equal(shapeEvent(boot, undefined, env(noApi)).tags.kind, 'boot-error');
	const screen = rejection('TypeError', "Cannot read properties of null (reading 'id')", [frame('app:///vite/mistems/ja-JP/a.js', 'f')]);
	assert.notEqual(shapeEvent(screen, { originalException: new TypeError("Cannot read properties of null (reading 'id')") }, env(noApi)), null);
	const denied = { code: 'PERMISSION_DENIED', id: '1370e5b7-d4eb-4566-bb1d-7748ee6a1838', kind: 'permission', message: 'Your app does not have the necessary permissions to use this endpoint.' };
	const api = rejection('Error', 'Object captured as promise rejection with keys: code, id, kind, message', [], { synthetic: true });
	assert.equal(shapeEvent(api, { originalException: denied }, env(noApi)).tags.kind, 'api');
});

test('MiAuth・手入力のトークンで /api/admin/ が PERMISSION_DENIED（MISSRIRICA-31 の形）は送らず、native のトークンと /api/admin/ 以外は送る', () => {
	const denied = { code: 'PERMISSION_DENIED', id: '1370e5b7-d4eb-4566-bb1d-7748ee6a1838', kind: 'permission', message: 'Your app does not have the necessary permissions to use this endpoint.' };
	const make = (tokenKind, path) => {
		const event = rejection('Error', 'Object captured as promise rejection with keys: code, id, kind, message', [], { synthetic: true });
		event.tags = { ...event.tags, server_host: 'misskey.bakedmochacha.net', token_kind: tokenKind };
		event.breadcrumbs = [
			{ category: 'fetch', data: { url: 'https://misskey.bakedmochacha.net/api/i/registry/get-all', method: 'POST', status_code: 200 } },
			{ category: 'fetch', data: { url: `https://misskey.bakedmochacha.net${path}`, method: 'POST', status_code: 403 } },
		];
		return event;
	};
	// 判定ごとに別の reason を渡す（同じ reason の 2 回目は送らない仕組みに当たらないように）
	assert.equal(shapeEvent(make('miauth', '/api/admin/abuse-user-reports'), { originalException: { ...denied } }, env()), null);
	assert.equal(shapeEvent(make('manual', '/api/admin/abuse-user-reports'), { originalException: { ...denied } }, env()), null);
	const native = shapeEvent(make('native', '/api/admin/abuse-user-reports'), { originalException: { ...denied } }, env());
	assert.equal(native.tags.api_endpoint, '/api/admin/abuse-user-reports');
	assert.deepEqual(native.fingerprint, ['misskey-api-error', 'PERMISSION_DENIED']);
	const other = shapeEvent(make('miauth', '/api/clips/favorite'), { originalException: { ...denied } }, env());
	assert.equal(other.tags.api_endpoint, '/api/clips/favorite');
});

test('シミュレータ・エミュレータからの報告は送らない', () => {
	const event = { ...rejection('TypeError', 'x', []), contexts: { device: { simulator: true } } };
	assert.equal(shapeEvent(event, { originalException: new TypeError('x') }, env()), null);
});

test('IndexedDB の接続切れ（MISSRIRICA-2T の形）: 自動で読み直すものは送らず、読み直した直後のものはタグを付けて送る', () => {
	const message = 'Connection to Indexed Database server lost. Refresh the page to try again';
	const make = () => ({ environment: 'ios', tags: { ...TAGS }, exception: { values: [{ type: 'Error', value: `UnknownError: ${message}`, mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } }] } });
	const hint = { originalException: new globalThis.DOMException(message, 'UnknownError') };
	assert.equal(shapeEvent(make(), hint, env({ idbLost: { now: 2_000, lastReloadAt: null, pageStartedAt: 1_000 } })), null);
	assert.equal(shapeEvent(make(), {}, env()), null);
	const out = shapeEvent(make(), hint, env({ idbLost: { now: 5_000, lastReloadAt: 900, pageStartedAt: 1_000 } }));
	assert.equal(out.tags.idb_lost, 'after-reload');
});

test('AbortError の reject（MISSRIRICA-3Y の形）は送らず、TimeoutError は通信の失敗として扱う', () => {
	const abort = rejection('AbortError', 'signal is aborted without reason', [frame('app:///vite/mistems/ja-JP/a.js', 'misskeyApi')]);
	assert.equal(shapeEvent(abort, { originalException: new globalThis.DOMException('signal is aborted without reason', 'AbortError') }, env()), null);
	const named = new Error('The operation was aborted.');
	named.name = 'AbortError';
	assert.equal(shapeEvent(rejection('AbortError', 'x', []), { originalException: named }, env()), null);
	const timeout = rejection('TimeoutError', 'signal timed out', [frame('app:///vite/mistems/ja-JP/a.js', 'misskeyApi')]);
	const out = shapeEvent(timeout, { originalException: new globalThis.DOMException('signal timed out', 'TimeoutError') }, env());
	assert.equal(out.tags.kind, 'network');
});

test('遷移の途中で裏に回って飛ばされたビュー遷移（MISSRIRICA-2A の形）は送らない', () => {
	const DOMEx = globalThis.DOMException;
	const msg = 'Skipping view transition because document visibility state has become hidden.';
	const vt = rejection('InvalidStateError', msg, [frame('app:///vite/shrimpia/ja-JP/theme.js', 'applyTheme')]);
	assert.equal(shapeEvent(vt, { originalException: new DOMEx(msg, 'InvalidStateError') }, env()), null);
});

test('画面が隠れて中断されたビュー遷移（MISSRIRICA-5D の形）は送らず、IndexedDB の InvalidStateError は送る', () => {
	const DOMEx = globalThis.DOMException;
	const msg = 'Transition was aborted because of invalid state. Document hidden';
	const vt = rejection('InvalidStateError', msg, [frame('app:///vite/io/ja-JP/theme.js', 'applyTheme')]);
	assert.equal(shapeEvent(vt, { originalException: new DOMEx(msg, 'InvalidStateError') }, env()), null);
	const idbMsg = "Failed to execute 'transaction' on 'IDBDatabase': A version change transaction is running.";
	const idb = rejection('InvalidStateError', idbMsg, [frame('app:///vite/io/ja-JP/idb.js', 'get')]);
	const out = shapeEvent(idb, { originalException: new DOMEx(idbMsg, 'InvalidStateError') }, env());
	assert.notEqual(out, null);
	assert.equal(out.exception.values[0].type, 'InvalidStateError');
});

test('同じ画面のエラーはページの読み込みごとに 3 件まで（MISSRIRICA-24 が 1 台から 115 件）', async () => {
	const { createRepeatLimiter } = await import('../../src/shell-sentry/repeat-limit.js');
	const e = env({ repeatLimiter: createRepeatLimiter() });
	const make = (line = 10) => rejection('TypeError', "Cannot read properties of undefined (reading 'filter')", [
		{ ...frame('app:///vite/mistems/ja-JP/c.js', '_e'), lineno: line, colno: 5 },
	]);
	const results = Array.from({ length: 5 }, () => shapeEvent(make(), { originalException: new TypeError('x') }, e));
	assert.deepEqual(results.map((r) => r != null), [true, true, true, false, false]);
	// 起きた場所が違えば別に数える
	assert.notEqual(shapeEvent(make(20), { originalException: new TypeError('x') }, e), null);
	// 起動エラーは数えない
	const boot = () => ({ message: 'frontend の起動に失敗（その他）: io', fingerprint: ['boot-error', 'other', 'io'], tags: { kind: 'boot-error', variant: 'io' } });
	for (let i = 0; i < 5; i++) assert.notEqual(shapeEvent(boot(), undefined, e), null);
});

test('ライブアップデートの失敗（2.0.4）: [OTA] を付け、段階と分類でまとめたまま送る', () => {
	const ota = {
		environment: 'android',
		message: 'ライブアップデートの取得に失敗しました（disk）',
		fingerprint: ['ota', 'download', 'disk'],
		tags: { kind: 'ota', ota_stage: 'download', ota_reason: 'disk', ota_version: '2.0.4+ota.20261208.1' },
	};
	const out = shapeEvent(ota, { originalException: ota.message }, env());
	assert.equal(out.message, '[OTA] ライブアップデートの取得に失敗しました（disk）');
	assert.deepEqual(out.fingerprint, ['ota', 'download', 'disk']);
	assert.equal(out.tags.kind, 'ota');
	assert.equal(out.tags.ota_reason, 'disk');
});

// tempura の MisskeyApiError（packages/frontend/src/utility/misskey-api.ts）と同じ形の Error
class TempuraMisskeyApiError extends Error {
	constructor(error, endpoint) {
		super(error.message ?? error.code ?? 'Misskey API error');
		this.name = error.code || 'MisskeyApiError';
		this.id = error.id;
		this.code = error.code;
		this.kind = error.kind;
		this.endpoint = endpoint;
	}
}

test('tempura の MisskeyApiError（MISSRIRICA-45 の形）: [API] の整形・ALREADY_*・管理用 API の権限不足のフィルタが効く', () => {
	const tempuraEvent = (code, message) => ({
		...rejection(code, message, [frame('app:///vite/tempura/ja-JP/a.js', 'toApiError')]),
		tags: { ...TAGS, variant: 'tempura', server_host: 'misskey.vip', token_kind: 'miauth' },
	});
	const denied = new TempuraMisskeyApiError({ code: 'PERMISSION_DENIED', id: '1370e5b7', kind: 'permission', message: 'Your app does not have the necessary permissions to use this endpoint.' }, 'charts/user/notes');
	const out = shapeEvent(tempuraEvent('PERMISSION_DENIED', denied.message), { originalException: denied }, env());
	assert.equal(out.exception.values[0].type, '[API] MisskeyApiError');
	assert.deepEqual(out.fingerprint, ['misskey-api-error', 'PERMISSION_DENIED']);
	// endpoint は reason のものを /api/ 付きで使う（breadcrumb が無くても分かる）
	assert.equal(out.tags.api_endpoint, '/api/charts/user/notes');
	assert.equal(out.tags.kind, 'api');
	// ALREADY_* は送らない
	const already = new TempuraMisskeyApiError({ code: 'ALREADY_CLIPPED', id: 'x', kind: 'client', message: 'The note has already been clipped.' }, 'clips/add-note');
	assert.equal(shapeEvent(tempuraEvent('ALREADY_CLIPPED', already.message), { originalException: already }, env()), null);
	// MiAuth のトークンで管理用 API の権限不足は送らない（endpoint は /api/ が付かない名前）
	const admin = new TempuraMisskeyApiError({ code: 'PERMISSION_DENIED', id: 'y', kind: 'permission', message: 'denied' }, 'admin/abuse-user-reports');
	assert.equal(shapeEvent(tempuraEvent('PERMISSION_DENIED', 'denied'), { originalException: admin }, env()), null);
});

test('tempura 以外の Error（name と code が一致しない・endpoint が無い）は API のエラーとして扱わない', async () => {
	const { isMisskeyApiError, apiEndpointOf } = await import('../../src/shell-sentry/misskey-api-error.js');
	const plain = new Error('x');
	assert.equal(isMisskeyApiError(plain), false);
	const withCode = Object.assign(new Error('y'), { code: 'ERR', endpoint: 'notes/create' }); // name は 'Error'
	assert.equal(isMisskeyApiError(withCode), false);
	const noEndpoint = Object.assign(new Error('z'), { code: 'ERR' });
	noEndpoint.name = 'ERR';
	assert.equal(isMisskeyApiError(noEndpoint), false);
	assert.equal(isMisskeyApiError(new TempuraMisskeyApiError({ code: 'NO_SUCH_NOTE', id: 'a', kind: 'client', message: 'No such note.' }, 'notes/show')), true);
	assert.equal(apiEndpointOf({ endpoint: '/api/i' }, []), '/api/i');
	assert.equal(apiEndpointOf({ endpoint: 'notes/show?x=1' }, []), '/api/notes/show');
	// URL のような endpoint は使わず breadcrumb から探す
	assert.equal(apiEndpointOf({ endpoint: 'https://x/api/i' }, [{ category: 'fetch', data: { url: 'https://x/api/meta', status_code: 500 } }]), '/api/meta');
});

test('前面に戻る・裏に回る瞬間の reject(null / undefined)（MISSRIRICA-5P・4N の形）は送らず、ほかの時刻と Error は送る', () => {
	const make = () => rejection('Error', 'Non-Error promise rejection captured with value: null', [frame('app:///sentry.js', 'oe', false)], { synthetic: true });
	const near = { online: true, visibilityState: 'visible', msSinceForeground: 900, msSinceVisibilityChange: 900 };
	assert.equal(shapeEvent(make(), { originalException: null }, env({ foreground: near })), null);
	assert.equal(shapeEvent(make(), { originalException: undefined }, env({ foreground: near })), null);
	// 裏に回った直後（前面に戻った時刻は古い）
	assert.equal(shapeEvent(make(), { originalException: null }, env({ foreground: { ...VISIBLE, msSinceVisibilityChange: 3_000 } })), null);
	// 裏に回っている間
	assert.equal(shapeEvent(make(), { originalException: null }, env({ foreground: { online: true, visibilityState: 'hidden', msSinceForeground: 60_000 } })), null);
	// 切り替えから時間がたっていれば送る（題名は Error でない値: null）
	const later = shapeEvent(make(), { originalException: null }, env({ foreground: { ...VISIBLE, msSinceVisibilityChange: 60_000 } }));
	assert.notEqual(later, null);
	assert.deepEqual(later.fingerprint, ['non-error', 'null']);
	// 元の値が無い（hint に originalException が無い）ときは落とさない
	assert.notEqual(shapeEvent(make(), {}, env({ foreground: near })), null);
	// Error での reject は切り替えの瞬間でも送る
	const err = rejection('TypeError', "Cannot read properties of null (reading 'x')", [frame('app:///vite/mistems/ja-JP/a.js', 'f')]);
	assert.notEqual(shapeEvent(err, { originalException: new TypeError("Cannot read properties of null (reading 'x')") }, env({ foreground: near })), null);
});

test('起動中の localStorage の容量超過（MISSRIRICA-6S の形）: シェルが読み直すものは送らず、読み直したあとのものはタグを付けて送る', () => {
	const make = () => ({ environment: 'ios', tags: { ...TAGS }, exception: { values: [{ type: 'QuotaExceededError', value: 'The quota has been exceeded.', mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } }] } });
	const hint = { originalException: new globalThis.DOMException('The quota has been exceeded.', 'QuotaExceededError') };
	// このページでシェルが読み直しを決めた
	assert.equal(shapeEvent(make(), hint, env({ storageFull: { now: 2_000, lastReloadAt: 1_500, pageStartedAt: 1_000 } })), null);
	// 印が無い（起動のあと・idbfallback:: のキーが無いなど、シェルが読み直さない）ものは今までどおり送る
	const plain = shapeEvent(make(), hint, env({ storageFull: { now: 2_000, lastReloadAt: null, pageStartedAt: 1_000 } }));
	assert.notEqual(plain, null);
	assert.equal(plain.tags.storage_full, undefined);
	// 読み直したあとのページでまた出た
	const out = shapeEvent(make(), hint, env({ storageFull: { now: 5_000, lastReloadAt: 900, pageStartedAt: 1_000 } }));
	assert.equal(out.tags.storage_full, 'after-reload');
});
