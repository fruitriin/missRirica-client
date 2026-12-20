// 通信の失敗のまとめ方（src/shell-sentry/network-failure.js）と、送らない判定（noise-filter.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	hostFromBreadcrumbs, hostFromMessage, isNetworkFailureEvent, networkFailureHost, rewriteNetworkFailureEvent,
} from '../../src/shell-sentry/network-failure.js';
import { FOREGROUND_GRACE_MS, shouldDropNetworkFailure } from '../../src/shell-sentry/noise-filter.js';

function typeError(message) {
	return new TypeError(message);
}

function eventOf(type, value, extra = {}) {
	return { exception: { values: [{ type, value, mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } }] }, ...extra };
}

test('isNetworkFailureEvent: fetch の通信そのものの失敗と時間切れだけを対象にする', () => {
	assert.equal(isNetworkFailureEvent({}, typeError('Failed to fetch')), true);
	assert.equal(isNetworkFailureEvent({}, typeError('Failed to fetch (misskey.io)')), true);
	assert.equal(isNetworkFailureEvent({}, typeError('Load failed (misskey.io)')), true);
	assert.equal(isNetworkFailureEvent({}, typeError('NetworkError when attempting to fetch resource.')), true);
	const timeout = new Error('signal timed out');
	timeout.name = 'TimeoutError';
	assert.equal(isNetworkFailureEvent({}, timeout), true);
	assert.equal(isNetworkFailureEvent({}, typeError("Cannot read properties of undefined (reading 'filter')")), false);
	const abort = new Error('aborted');
	abort.name = 'AbortError';
	assert.equal(isNetworkFailureEvent({}, abort), false);
	// 元の例外が無ければイベントの型と値で見る
	assert.equal(isNetworkFailureEvent(eventOf('TypeError', 'Load failed'), undefined), true);
	assert.equal(isNetworkFailureEvent(eventOf('TypeError', 'x is not a function'), undefined), false);
	assert.equal(isNetworkFailureEvent({ message: 'Failed to fetch' }, undefined), false);
});

test('hostFromMessage: 文言の末尾の (ホスト) を取る', () => {
	assert.equal(hostFromMessage('Failed to fetch (misskey.gamelore.fun)'), 'misskey.gamelore.fun');
	assert.equal(hostFromMessage('Load failed (Misskey.IO)'), 'misskey.io');
	assert.equal(hostFromMessage('Load failed (localhost:3000)'), 'localhost:3000');
	assert.equal(hostFromMessage('Failed to fetch'), null);
	assert.equal(hostFromMessage('Failed to fetch (see https://x)'), null);
	assert.equal(hostFromMessage(undefined), null);
});

test('hostFromBreadcrumbs: 応答の無かった最後の通信の接続先', () => {
	const crumbs = [
		{ category: 'fetch', level: 'error', data: { method: 'POST', url: 'https://misskey.io/api/i' } },
		{ category: 'fetch', data: { method: 'POST', url: 'https://misskey.io/api/meta', status_code: 200 } },
		{ category: 'navigation', data: { to: '/' } },
	];
	assert.equal(hostFromBreadcrumbs(crumbs), 'misskey.io');
	assert.equal(hostFromBreadcrumbs([{ category: 'fetch', data: { url: '/client-assets/a.mp3' } }]), 'shell');
	assert.equal(hostFromBreadcrumbs([crumbs[1]]), null);
	assert.equal(hostFromBreadcrumbs(undefined), null);
});

test('networkFailureHost: 文言 → breadcrumb → 接続先のタグ → unknown の順', () => {
	const crumbs = [{ category: 'fetch', data: { url: 'https://rhythmisskey.games/api/chat/history' } }];
	assert.equal(networkFailureHost(eventOf('TypeError', 'Load failed (misskey.io)', { breadcrumbs: crumbs })), 'misskey.io');
	assert.equal(networkFailureHost(eventOf('TypeError', 'Load failed', { breadcrumbs: crumbs })), 'rhythmisskey.games');
	assert.equal(networkFailureHost(eventOf('TypeError', 'Load failed', { tags: { server_host: 'misskey.systems' } })), 'misskey.systems');
	assert.equal(networkFailureHost(eventOf('TypeError', 'Load failed')), 'unknown');
});

test('rewriteNetworkFailureEvent: ホストと variant でまとめ、warning にする', () => {
	const event = eventOf('TypeError', 'Failed to fetch (misskey.gamelore.fun)', { level: 'error', tags: { variant: 'mistems' } });
	assert.equal(rewriteNetworkFailureEvent(event, { variant: 'mistems' }), 'misskey.gamelore.fun');
	assert.deepEqual(event.fingerprint, ['network', 'misskey.gamelore.fun', 'mistems']);
	assert.equal(event.level, 'warning');
	assert.equal(event.tags.network_host, 'misskey.gamelore.fun');
	assert.equal(event.tags.variant, 'mistems');
	const noVariant = eventOf('TypeError', 'Load failed (misskey.io)');
	rewriteNetworkFailureEvent(noVariant);
	assert.deepEqual(noVariant.fingerprint, ['network', 'misskey.io', 'none']);
});

test('shouldDropNetworkFailure: オフライン・裏・前面に戻った直後は送らない', () => {
	assert.equal(shouldDropNetworkFailure({ online: false, visibilityState: 'visible' }), true);
	assert.equal(shouldDropNetworkFailure({ online: true, visibilityState: 'hidden' }), true);
	assert.equal(shouldDropNetworkFailure({ online: true, visibilityState: 'visible', msSinceForeground: 1200 }), true);
	assert.equal(shouldDropNetworkFailure({ online: true, visibilityState: 'visible', msSinceForeground: FOREGROUND_GRACE_MS }), false);
	assert.equal(shouldDropNetworkFailure({ online: true, visibilityState: 'visible', msSinceForeground: null }), false);
	assert.equal(shouldDropNetworkFailure({ online: undefined, visibilityState: undefined }), false);
	assert.equal(shouldDropNetworkFailure(), false);
});

test('failedRequestsTo / rewriteNetworkFailureEvent: 失敗した API のパスと広がりをタグに載せ、fingerprint は変えない（MISSRIRICA-7D の形）', async () => {
	const { failedRequestsTo, networkFailureScope } = await import('../../src/shell-sentry/network-failure.js');
	const crumbs = [
		{ category: 'fetch', data: { method: 'GET', url: 'https://misskey.flowers/api/emojis', status_code: 200 } },
		{ category: 'fetch', level: 'error', data: { method: 'POST', url: 'https://misskey.flowers/api/meta' } },
		{ category: 'fetch', level: 'error', data: { method: 'POST', url: 'https://misskey.flowers/api/meta' } },
		{ category: 'fetch', level: 'error', data: { method: 'POST', url: 'https://other.example/api/meta' } },
		{ category: 'fetch', level: 'error', data: { method: 'POST', url: 'https://misskey.flowers/api/i' } },
	];
	const r = failedRequestsTo(crumbs, 'misskey.flowers');
	assert.equal(r.last, '/api/i');
	assert.deepEqual(r.counts, { '/api/i': 1, '/api/meta': 2 });
	assert.equal(r.distinct, 2);
	assert.equal(failedRequestsTo(crumbs, 'unknown').distinct, 2);
	assert.deepEqual(failedRequestsTo(undefined, 'x'), { last: null, counts: {}, distinct: 0 });
	assert.equal(networkFailureScope(0), 'unknown');
	assert.equal(networkFailureScope(1), 'one-endpoint');
	assert.equal(networkFailureScope(3), 'many-endpoints');

	const event = eventOf('TypeError', 'Failed to fetch (misskey.flowers)', { breadcrumbs: crumbs });
	rewriteNetworkFailureEvent(event, { variant: 'hanami' });
	assert.deepEqual(event.fingerprint, ['network', 'misskey.flowers', 'hanami']);
	assert.equal(event.tags.network_endpoint, '/api/i');
	assert.equal(event.tags.network_scope, 'many-endpoints');
	assert.deepEqual(event.extra.network_failures, { '/api/i': 1, '/api/meta': 2 });

	// io の /api/usage だけが落ちる（MISSRIRICA-1Q の形）
	const usage = eventOf('TypeError', 'Load failed (misskey.io)', { breadcrumbs: [
		{ category: 'fetch', data: { url: 'https://misskey.io/api/meta', status_code: 200 } },
		{ category: 'fetch', data: { url: 'https://misskey.io/api/usage' } },
	] });
	rewriteNetworkFailureEvent(usage, { variant: 'io' });
	assert.equal(usage.tags.network_endpoint, '/api/usage');
	assert.equal(usage.tags.network_scope, 'one-endpoint');

	// 記録に失敗が無い（MISSRIRICA-7X の形）
	const none = eventOf('TypeError', 'Load failed', { tags: { server_host: 'voskey.icalo.net' }, breadcrumbs: [
		{ category: 'fetch', data: { url: 'https://voskey.icalo.net/api/i', status_code: 200 } },
	] });
	rewriteNetworkFailureEvent(none, { variant: 'voskey' });
	assert.equal(none.tags.network_endpoint, 'unknown');
	assert.equal(none.tags.network_scope, 'unknown');
	assert.equal(none.extra, undefined);
});
