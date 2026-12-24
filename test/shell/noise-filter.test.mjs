import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	isAiScriptError, isAlreadyStateApiError, isRemoteLookupFailure, isDevEvent, isRestrictedTokenAdminDenied, isSimulatorEvent,
	shouldDropNetworkFailureBeforeFirstApi,
} from '../../src/shell-sentry/noise-filter.js';

test('開発・検証の環境からの報告は送らない', () => {
	assert.equal(isDevEvent({ environment: 'web' }), true);
	assert.equal(isDevEvent({ environment: 'ios', tags: { server_host: 'dev1.localhost:3080' } }), true);
	assert.equal(isDevEvent({ environment: 'android', tags: { server_host: 'localhost' } }), true);
	assert.equal(isDevEvent({ environment: 'ios', tags: { server_host: 'web.mistems-main.orb.local' } }), true);
	assert.equal(isDevEvent({ environment: 'ios', tags: { server_host: '127.0.0.1:3000' } }), true);
});

test('製品のアプリから本番のサーバーへの報告は送る', () => {
	assert.equal(isDevEvent({ environment: 'ios', tags: { server_host: 'misskey.systems' } }), false);
	assert.equal(isDevEvent({ environment: 'android', tags: { server_host: 'misskey.gamelore.fun' } }), false);
	assert.equal(isDevEvent({ environment: 'android' }), false);
	assert.equal(isDevEvent({ environment: 'ios', tags: { server_host: 'localhost.example.com' } }), false);
});

test('ririca:sentryDevReports を on にすると開発の環境からも送る', () => {
	assert.equal(isDevEvent({ environment: 'web' }, { optIn: true }), false);
});

// @syuilo/aiscript の error.js と同じ形（クラスのフィールドで name と info を持つ）
class AiScriptError extends Error {
	name = 'AiScript';
	info;
	constructor(message, info) {
		super(message);
		this.info = info;
	}
}
class AiScriptRuntimeError extends AiScriptError {
	name = 'Runtime';
}
class AiScriptUserError extends AiScriptRuntimeError {
	name = '';
}

test('AiScript の実行時エラーは送らない', () => {
	assert.equal(isAiScriptError(new AiScriptRuntimeError('Cannot read prop of null. (reading index_of)')), true);
	assert.equal(isAiScriptError(new AiScriptError('x', { pos: 1 })), true);
	assert.equal(isAiScriptError(new AiScriptUserError('abort')), true);
});

test('素のエラーや Misskey の API のエラーは送る', () => {
	assert.equal(isAiScriptError(new TypeError("null is not an object (evaluating 'e.scrollTop')")), false);
	assert.equal(isAiScriptError(new Error('Runtime')), false);
	const named = new Error('x');
	named.name = 'Runtime';
	assert.equal(isAiScriptError(named), false);
	assert.equal(isAiScriptError({ code: 'X', id: 'y', kind: 'client', message: 'm' }), false);
	assert.equal(isAiScriptError({ name: 'Runtime', info: {} }), false);
	assert.equal(isAiScriptError(null), false);
	assert.equal(isAiScriptError('Runtime'), false);
});

test('シミュレータ・エミュレータからの報告は開発の環境とみなして送らない', () => {
	// @sentry/capacitor の DeviceContext がネイティブの端末情報を合わせたイベント
	assert.equal(isDevEvent({ environment: 'ios', contexts: { device: { simulator: true } }, tags: { server_host: 'misskey.io' } }), true);
	assert.equal(isDevEvent({ environment: 'android', contexts: { device: { simulator: true } } }), true);
	// ネイティブの端末情報が無いときの Android エミュレータの UA
	const emulatorUa = 'Mozilla/5.0 (Linux; Android 16; sdk_gphone64_arm64 Build/BP22.250325.006; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36';
	assert.equal(isDevEvent({ environment: 'android', request: { headers: { 'User-Agent': emulatorUa } } }), true);
	assert.equal(isSimulatorEvent({ request: { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 10; Android SDK built for x86 Build/QSR1; wv)' } } }), true);
	// 送りたいときは従来どおり ririca:sentryDevReports で送れる
	assert.equal(isDevEvent({ environment: 'ios', contexts: { device: { simulator: true } } }, { optIn: true }), false);
});

test('実機からの報告は送る（simulator: false・実機の UA）', () => {
	assert.equal(isDevEvent({ environment: 'ios', contexts: { device: { simulator: false, model: 'iPhone15,2' } }, tags: { server_host: 'misskey.gamelore.fun' } }), false);
	const deviceUa = 'Mozilla/5.0 (Linux; Android 16; XQ-ES44 Build/70.2.A.4.203; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36';
	assert.equal(isDevEvent({ environment: 'android', contexts: { device: { simulator: false } }, request: { headers: { 'User-Agent': deviceUa } } }), false);
	assert.equal(isSimulatorEvent({}), false);
	assert.equal(isSimulatorEvent(null), false);
});

test('API のエラーのうち ALREADY_* だけを状態のぶつかりとみなす', () => {
	const apiError = (code) => ({ code, id: 'x', kind: 'client', message: 'm' });
	for (const code of ['ALREADY_CLIPPED', 'ALREADY_FAVORITED', 'ALREADY_REACTED', 'ALREADY_FOLLOWING', 'ALREADY_EXPIRED']) {
		assert.equal(isAlreadyStateApiError(apiError(code)), true, code);
	}
	for (const code of ['PERMISSION_DENIED', 'INVALID_PARAM', 'NO_SUCH_NOTE', 'RATE_LIMIT_EXCEEDED', 'NOT_ALREADY', 'already_clipped']) {
		assert.equal(isAlreadyStateApiError(apiError(code)), false, code);
	}
	assert.equal(isAlreadyStateApiError(null), false);
	assert.equal(isAlreadyStateApiError({ message: 'ALREADY_CLIPPED' }), false);
});

test('AbortError の reject は送らず、TimeoutError やほかのエラーは対象外', async () => {
	const { isAbortError } = await import('../../src/shell-sentry/noise-filter.js');
	assert.equal(isAbortError(new globalThis.DOMException('signal is aborted without reason', 'AbortError')), true);
	const named = new Error('aborted');
	named.name = 'AbortError';
	assert.equal(isAbortError(named), true);
	assert.equal(isAbortError(new globalThis.DOMException('signal timed out', 'TimeoutError')), false);
	assert.equal(isAbortError(new TypeError('Failed to fetch')), false);
	assert.equal(isAbortError('AbortError'), false);
	assert.equal(isAbortError(null), false);
});

test('画面が隠れて中断されたビュー遷移の InvalidStateError は送らず、ほかの InvalidStateError は対象外（MISSRIRICA-5D）', async () => {
	const { isViewTransitionAborted } = await import('../../src/shell-sentry/noise-filter.js');
	const DOMEx = globalThis.DOMException;
	assert.equal(isViewTransitionAborted(new DOMEx('Transition was aborted because of invalid state. Document hidden', 'InvalidStateError')), true);
	// 後ろの文言に依存しない
	assert.equal(isViewTransitionAborted(new DOMEx('Transition was aborted because of invalid state', 'InvalidStateError')), true);
	assert.equal(isViewTransitionAborted(new DOMEx('Transition was aborted because of invalid state. Something else', 'InvalidStateError')), true);
	// iOS で遷移の途中に画面の大きさが変わったもの（MISSRIRICA-5Z）
	assert.equal(isViewTransitionAborted(new DOMEx('Skipping view transition because viewport size changed.', 'InvalidStateError')), true);
	assert.equal(isViewTransitionAborted(new DOMEx('Skipping view transition because viewport size changed.', 'AbortError')), false);
	// iOS で遷移の途中に裏に回ったもの（MISSRIRICA-2A、2026-12-25）
	assert.equal(isViewTransitionAborted(new DOMEx('Skipping view transition because document visibility state has become hidden.', 'InvalidStateError')), true);
	assert.equal(isViewTransitionAborted(new DOMEx('Skipping view transition because document visibility state has become hidden.', 'AbortError')), false);
	// ほかの InvalidStateError（IndexedDB など）は送る
	assert.equal(isViewTransitionAborted(new DOMEx("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.", 'InvalidStateError')), false);
	assert.equal(isViewTransitionAborted(new DOMEx('An attempt was made to use an object that is not, or is no longer, usable', 'InvalidStateError')), false);
	// name が違えば同じ文言でも対象外
	assert.equal(isViewTransitionAborted(new DOMEx('Transition was aborted because of invalid state. Document hidden', 'AbortError')), false);
	assert.equal(isViewTransitionAborted(new Error('Transition was aborted because of invalid state. Document hidden')), false);
	assert.equal(isViewTransitionAborted('Transition was aborted because of invalid state'), false);
	assert.equal(isViewTransitionAborted(null), false);
	assert.equal(isViewTransitionAborted(undefined), false);
});

test('起動から API がまだ 1 件も成功していない間の通信の失敗は送らない（MISSRIRICA-4Q）', () => {
	assert.equal(shouldDropNetworkFailureBeforeFirstApi({ booting: true, apiSucceeded: false }), true);
});

test('API が 1 件でも成功したあと・起動を始める前・状態が分からないときは送る', () => {
	assert.equal(shouldDropNetworkFailureBeforeFirstApi({ booting: true, apiSucceeded: true }), false);
	assert.equal(shouldDropNetworkFailureBeforeFirstApi({ booting: false, apiSucceeded: false }), false);
	assert.equal(shouldDropNetworkFailureBeforeFirstApi(null), false);
	assert.equal(shouldDropNetworkFailureBeforeFirstApi(undefined), false);
	assert.equal(shouldDropNetworkFailureBeforeFirstApi({}), false);
});

const DENIED = { code: 'PERMISSION_DENIED', id: '1370e5b7-d4eb-4566-bb1d-7748ee6a1838', kind: 'permission', message: 'Your app does not have the necessary permissions to use this endpoint.' };

test('MiAuth・手入力のトークンで /api/admin/ が PERMISSION_DENIED になったものは送らない（MISSRIRICA-31）', () => {
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'miauth', endpoint: '/api/admin/abuse-user-reports' }), true);
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'manual', endpoint: '/api/admin/emoji/list' }), true);
});

test('パスワードログインのトークン・/api/admin/ 以外・ほかのエラーコードの権限不足は送る', () => {
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'native', endpoint: '/api/admin/abuse-user-reports' }), false);
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'unknown', endpoint: '/api/admin/abuse-user-reports' }), false);
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { endpoint: '/api/admin/abuse-user-reports' }), false);
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'miauth', endpoint: '/api/clips/favorite' }), false);
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'miauth', endpoint: '/api/administrator' }), false);
	assert.equal(isRestrictedTokenAdminDenied(DENIED, { tokenKind: 'miauth', endpoint: null }), false);
	assert.equal(isRestrictedTokenAdminDenied({ ...DENIED, code: 'NO_SUCH_NOTE' }, { tokenKind: 'miauth', endpoint: '/api/admin/abuse-user-reports' }), false);
	assert.equal(isRestrictedTokenAdminDenied(null, { tokenKind: 'miauth', endpoint: '/api/admin/abuse-user-reports' }), false);
});

test('NOT_REACTED も状態のぶつかりとみなし、ap/show の REQUEST_FAILED だけをリモートの取得の失敗とみなす', () => {
	const apiError = (code) => ({ code, id: 'x', kind: 'client', message: 'm' });
	assert.equal(isAlreadyStateApiError(apiError('NOT_REACTED')), true);
	assert.equal(isAlreadyStateApiError(apiError('NOT_FOLLOWING')), false);
	assert.equal(isRemoteLookupFailure(apiError('REQUEST_FAILED'), { endpoint: '/api/ap/show' }), true);
	assert.equal(isRemoteLookupFailure(apiError('REQUEST_FAILED'), { endpoint: '/api/notes/create' }), false);
	assert.equal(isRemoteLookupFailure(apiError('REQUEST_FAILED'), {}), false);
	assert.equal(isRemoteLookupFailure(apiError('NO_SUCH_OBJECT'), { endpoint: '/api/ap/show' }), false);
	assert.equal(isRemoteLookupFailure(null, { endpoint: '/api/ap/show' }), false);
});

test('消えたノートへのリアクション（notes/reactions/create・delete・notes/reactions の NO_SUCH_NOTE）は送らず、notes/show の NO_SUCH_NOTE は送る（MISSRIRICA-4Y）', async () => {
	const { isVanishedNoteReaction } = await import('../../src/shell-sentry/noise-filter.js');
	const noSuchNote = { code: 'NO_SUCH_NOTE', id: 'x', kind: 'client', message: 'No such note.' };
	assert.equal(isVanishedNoteReaction(noSuchNote, { endpoint: '/api/notes/reactions/create' }), true);
	assert.equal(isVanishedNoteReaction(noSuchNote, { endpoint: '/api/notes/reactions/delete' }), true);
	assert.equal(isVanishedNoteReaction(noSuchNote, { endpoint: '/api/notes/reactions' }), true);
	// 共有・通知のタップで開くノートを取れない不具合の手がかり
	assert.equal(isVanishedNoteReaction(noSuchNote, { endpoint: '/api/notes/show' }), false);
	assert.equal(isVanishedNoteReaction(noSuchNote, { endpoint: '/api/notes/reactions/create/x' }), false);
	// どの API か分からないときは送る
	assert.equal(isVanishedNoteReaction(noSuchNote, { endpoint: null }), false);
	assert.equal(isVanishedNoteReaction(noSuchNote), false);
	// リアクションの API でも、ほかの code は送る
	assert.equal(isVanishedNoteReaction({ ...noSuchNote, code: 'NO_SUCH_EMOJI' }, { endpoint: '/api/notes/reactions/create' }), false);
	assert.equal(isVanishedNoteReaction(null, { endpoint: '/api/notes/reactions/create' }), false);
});
