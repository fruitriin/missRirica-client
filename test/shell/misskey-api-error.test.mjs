// Misskey の API のエラーを Sentry で読める形に直す処理（src/shell-sentry/misskey-api-error.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSeenSet, findApiEndpoint, isMisskeyApiError, rewriteMisskeyApiErrorEvent, scrubText } from '../../src/shell-sentry/misskey-api-error.js';

const REASON = { code: 'RATE_LIMIT_EXCEEDED', id: 'd5826d14-3982-4d2e-8011-b9e9f02499ef', kind: 'client', message: 'Rate limit exceeded. Please try again later.' };

test('isMisskeyApiError: { code, id, kind, message } のプレーンなオブジェクトだけを対象にする', () => {
	assert.equal(isMisskeyApiError(REASON), true);
	assert.equal(isMisskeyApiError(new Error('x')), false);
	assert.equal(isMisskeyApiError({ code: 'X' }), false);
	assert.equal(isMisskeyApiError(null), false);
	assert.equal(isMisskeyApiError('RATE_LIMIT_EXCEEDED'), false);
});

test('scrubText: URL のクエリとトークンらしき文字列を伏せる', () => {
	assert.equal(scrubText('see https://misskey.io/api/i?i=abc#x now'), 'see https://misskey.io/api/i now');
	assert.equal(scrubText('token AbCdEf0123456789xyz bad'), 'token [伏せ字] bad');
});

test('findApiEndpoint: 失敗した /api/ の通信を優先し、無ければ最後の /api/ の通信', () => {
	const crumbs = [
		{ category: 'fetch', data: { url: 'https://yami.ski/api/notes/create', status_code: 400 } },
		{ category: 'fetch', data: { url: 'https://yami.ski/api/i', status_code: 200 } },
		{ category: 'navigation', data: { to: '/api/x' } },
	];
	assert.equal(findApiEndpoint(crumbs), '/api/notes/create');
	assert.equal(findApiEndpoint([crumbs[1]]), '/api/i');
	assert.equal(findApiEndpoint([{ category: 'fetch', data: { url: 'https://x/assets/a.js', status_code: 404 } }]), null);
	assert.equal(findApiEndpoint(undefined), null);
});

test('rewriteMisskeyApiErrorEvent: 例外の型・文言・fingerprint・context・tag を書き換える', () => {
	const event = {
		exception: { values: [{ type: 'Error', value: 'Object captured as exception with keys: code, id, kind, message' }] },
		extra: { __serialized__: { ...REASON } },
		breadcrumbs: [{ category: 'fetch', data: { url: 'https://yami.ski/api/notes/reactions/create', status_code: 429 } }],
	};
	assert.equal(rewriteMisskeyApiErrorEvent(event, REASON), true);
	assert.equal(event.exception.values[0].type, 'MisskeyApiError');
	assert.equal(event.exception.values[0].value, 'Misskey API エラー RATE_LIMIT_EXCEEDED: Rate limit exceeded. Please try again later.');
	assert.deepEqual(event.fingerprint, ['misskey-api-error', 'RATE_LIMIT_EXCEEDED']);
	assert.equal(event.contexts.misskey_api_error.id, REASON.id);
	assert.equal(event.contexts.misskey_api_error.kind, 'client');
	assert.equal(event.tags.api_endpoint, '/api/notes/reactions/create');
	assert.equal(event.extra.__serialized__, undefined);
});

test('rewriteMisskeyApiErrorEvent: 対象でなければ何もしない', () => {
	const event = { exception: { values: [{ type: 'Error', value: 'x' }] } };
	assert.equal(rewriteMisskeyApiErrorEvent(event, new Error('x')), false);
	assert.equal(event.exception.values[0].value, 'x');
});

test('createSeenSet: 同じ reason は 1 回だけ', () => {
	const seen = createSeenSet();
	assert.equal(seen.first(REASON), true);
	assert.equal(seen.first(REASON), false);
	assert.equal(seen.first({ ...REASON }), true);
});

test('rewriteMisskeyApiErrorEvent: mechanism.synthetic を外し、sentry.js だけのスタックは消す', () => {
	const event = {
		exception: { values: [{
			type: 'Error',
			value: 'Object captured as exception with keys: code, id, kind, message',
			mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false, synthetic: true },
			stacktrace: { frames: [
				{ filename: '[native code]', function: 'Promise' },
				{ filename: 'app:///sentry.js', function: 'le' },
				{ filename: 'app:///sentry.js', function: 'oe' },
			] },
		}] },
	};
	assert.equal(rewriteMisskeyApiErrorEvent(event, REASON), true);
	const exception = event.exception.values[0];
	assert.equal('synthetic' in exception.mechanism, false);
	assert.equal(exception.mechanism.handled, false);
	assert.equal(exception.stacktrace, undefined);
	assert.equal(`${exception.type}: ${exception.value}`, 'MisskeyApiError: Misskey API エラー RATE_LIMIT_EXCEEDED: Rate limit exceeded. Please try again later.');
});

test('rewriteMisskeyApiErrorEvent: frontend のフレームが混ざるスタックは残す', () => {
	const frames = [
		{ filename: 'app:///vite/2026.11.1/ja-JP/abc123.js', function: 'Xe' },
		{ filename: 'app:///sentry.js', function: 'le' },
	];
	const event = { exception: { values: [{ type: 'Error', value: 'x', mechanism: { synthetic: true }, stacktrace: { frames } }] } };
	rewriteMisskeyApiErrorEvent(event, REASON);
	assert.equal(event.exception.values[0].stacktrace.frames.length, 2);
	assert.equal('synthetic' in event.exception.values[0].mechanism, false);
});
