// パスワードログインの失敗の文言（src/shell/signin-error.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	CAPTCHA_GUIDE,
	describeSigninFailure,
	interpretLegacySignin,
	isCaptchaFailure,
	isSigninFlowMissing,
	securitySettingsUrl,
	signinErrorMessages,
} from '../../src/shell/signin-error.js';

// 本番（misskey.systems など、Turnstile が有効なサーバー）で返る形
const TURNSTILE_400 = { statusCode: 400, error: 'Bad Request', message: 'CaptchaError: turnstile-failed: no response provided' };

test('signinErrorMessages: 最上位の message・文字列の error・error.message・error.code を集める', () => {
	assert.deepEqual(signinErrorMessages(TURNSTILE_400), ['CaptchaError: turnstile-failed: no response provided', 'Bad Request']);
	assert.deepEqual(signinErrorMessages({ error: { message: 'm', code: 'C', id: 'x' } }), ['m', 'C']);
	assert.deepEqual(signinErrorMessages(null), []);
	assert.deepEqual(signinErrorMessages('<html>'), []);
});

test('isCaptchaFailure: 最上位の message の CaptchaError を拾う', () => {
	assert.equal(isCaptchaFailure(400, TURNSTILE_400), true);
});

test('isCaptchaFailure: error.message 側や、CaptchaError を含まない古い版の文言でも拾う', () => {
	assert.equal(isCaptchaFailure(400, { error: { message: 'CaptchaError: hcaptcha-failed: x' } }), true);
	assert.equal(isCaptchaFailure(400, { statusCode: 400, message: 'turnstile-failed: no response provided' }), true);
	assert.equal(isCaptchaFailure(400, { message: 'recaptcha-failed: invalid' }), true);
});

test('isCaptchaFailure: captcha と関係ない失敗や 2xx は拾わない', () => {
	assert.equal(isCaptchaFailure(403, { error: { id: '932c904e-9460-45b7-9ce6-7ed33be7eb2c' } }), false);
	assert.equal(isCaptchaFailure(200, TURNSTILE_400), false);
	assert.equal(isCaptchaFailure(400, null), false);
});

test('describeSigninFailure: captcha は案内の本文を返す', () => {
	const r = describeSigninFailure({ status: 400, json: TURNSTILE_400 });
	assert.equal(r.kind, 'captcha');
	assert.equal(r.message, CAPTCHA_GUIDE.lead);
	assert.match(r.message, /captcha（ロボットでないことの確認）/);
});

test('describeSigninFailure: 429 は回数制限の文言（待ってからもう一度）', () => {
	const json = { error: { message: 'Too many failed attempts to sign in. Try again later.', code: 'TOO_MANY_AUTHENTICATION_FAILURES', id: '22d05606-fbcf-421a-a2db-b32610dcfd1b' } };
	const r = describeSigninFailure({ status: 429, json });
	assert.equal(r.kind, 'rate-limit');
	assert.match(r.message, /しばらく待ってからもう一度お試しください/);
	// 本文が無い 429（プロキシの制限など）も同じ扱い
	assert.equal(describeSigninFailure({ status: 429, json: null }).kind, 'rate-limit');
});

test('describeSigninFailure: error.id ごとの文言', () => {
	assert.equal(describeSigninFailure({ status: 403, json: { error: { id: '932c904e-9460-45b7-9ce6-7ed33be7eb2c' } } }).message, 'ユーザー名かパスワードが正しくありません。');
	assert.match(describeSigninFailure({ status: 403, json: { error: { id: '932c904e-9460-45b7-9ce6-7ed33be7eb2c' } }, otpSent: true }).message, /パスワードか確認コード/);
	assert.equal(describeSigninFailure({ status: 403, json: { error: { id: 'cdf1235b-ac71-46d4-a3a6-84ccce48df6f' } } }).kind, 'wrong-code');
	assert.equal(describeSigninFailure({ status: 404, json: { error: { id: '6cc579cc-885d-43d8-95c2-b8c7fc963280' } } }).kind, 'no-user');
	assert.equal(describeSigninFailure({ status: 403, json: { error: { id: 'e03a5f46-d309-4865-9b69-56282d94e1eb' } } }).kind, 'suspended');
});

test('describeSigninFailure: 知らない失敗は最上位の message か error.message を添える', () => {
	assert.equal(describeSigninFailure({ status: 400, json: { statusCode: 400, error: 'Bad Request', message: 'body must be object' } }).message, 'ログインに失敗しました（HTTP 400）。body must be object');
	assert.equal(describeSigninFailure({ status: 400, json: { error: { message: 'nope' } } }).message, 'ログインに失敗しました（HTTP 400）。nope');
	assert.equal(describeSigninFailure({ status: 400, json: null }).message, 'ログインに失敗しました（HTTP 400）。');
	assert.match(describeSigninFailure({ status: 403, json: { error: { id: 'unknown' } } }).message, /HTTP 403/);
	assert.equal(describeSigninFailure({ status: 502, json: null }).kind, 'server');
});


test('securitySettingsUrl: サーバーのセキュリティ設定の URL', () => {
	assert.equal(securitySettingsUrl('https://misskey.systems'), 'https://misskey.systems/settings/security');
	assert.equal(securitySettingsUrl('http://dev1.localhost:3080/'), 'http://dev1.localhost:3080/settings/security');
});

test('isSigninFlowMissing: signin-flow の無いサーバー（404・error.id なし）を見分ける（2026-12-20、Plan 0018）', () => {
	// mkkey.net（Cluckey）: 本文が JSON でない "Not Found"
	assert.equal(isSigninFlowMissing(404, null), true);
	// Fastify の既定の 404
	assert.equal(isSigninFlowMissing(404, { message: 'Route POST:/api/signin-flow not found', error: 'Not Found', statusCode: 404 }), true);
	// signin-flow の「ユーザーがいない」は error.id を持つ
	assert.equal(isSigninFlowMissing(404, { error: { id: '6cc579cc-885d-43d8-95c2-b8c7fc963280' } }), false);
	assert.equal(isSigninFlowMissing(400, null), false);
	assert.equal(isSigninFlowMissing(200, { finished: true, i: 'x' }), false);
});

test('interpretLegacySignin: 古い /api/signin の成功・確認コードの要求・失敗（2026-12-20、Plan 0018）', () => {
	assert.deepEqual(interpretLegacySignin({ status: 200, json: { id: 'u1', i: 'tok' } }), { kind: 'ok', token: 'tok' });
	// 2 段階認証で確認コードが無い: セキュリティキーのチャレンジ（Misskey 2024.9 まで・Cluckey）か、キーが無い印（Cluckey）
	assert.deepEqual(interpretLegacySignin({ status: 200, json: { challenge: 'c', challengeId: 'id', securityKeys: [] } }), { kind: 'need-code' });
	assert.deepEqual(interpretLegacySignin({ status: 403, json: { error: { id: 'f27fd449-9af4-4841-9249-1f989b9fa4a4' } } }), { kind: 'need-code' });
	// 確認コードを送ったのに i が無ければ失敗
	assert.equal(interpretLegacySignin({ status: 200, json: { challenge: 'c' }, otpSent: true }).kind, 'failure');
	const wrong = interpretLegacySignin({ status: 403, json: { error: { id: '932c904e-9460-45b7-9ce6-7ed33be7eb2c' } } });
	assert.equal(wrong.kind, 'failure');
	assert.equal(wrong.failure.kind, 'wrong-password');
	assert.equal(interpretLegacySignin({ status: 403, json: { error: { id: 'cdf1235b-ac71-46d4-a3a6-84ccce48df6f' } }, otpSent: true }).failure.kind, 'wrong-code');
	assert.equal(interpretLegacySignin({ status: 404, json: { error: { id: '6cc579cc-885d-43d8-95c2-b8c7fc963280' } } }).failure.kind, 'no-user');
	assert.equal(interpretLegacySignin({ status: 403, json: { error: { id: 'c9a4e2b1-7f3d-4a2e-9e1c-0d5b8a4e6f2a' } } }).failure.kind, 'suspended');
	assert.equal(interpretLegacySignin({ status: 429, json: { error: { id: '22d05606-fbcf-421a-a2db-b32610dcfd1b' } } }).failure.kind, 'rate-limit');
});
