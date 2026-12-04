import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAiScriptError, isDevEvent } from '../../src/shell-sentry/noise-filter.js';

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
