// 報告の種類・題名・in_app の整え方（src/shell-sentry/event-kind.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	adjustInAppFrames, classifyKind, describeNonErrorValue, hasExplicitFingerprint, isCapacitorException, isMinifiedName, layerOf,
	prefixTitle, rewriteMeaninglessTitle, topInAppFrame,
} from '../../src/shell-sentry/event-kind.js';

const frame = (filename, fn = null, in_app = true) => ({ filename, function: fn, in_app });

function exceptionEvent(type, value, { frames, synthetic = false, ...rest } = {}) {
	const mechanism = { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false };
	if (synthetic) mechanism.synthetic = true;
	return { exception: { values: [{ type, value, mechanism, ...(frames ? { stacktrace: { frames } } : {}) }] }, ...rest };
}

test('prefixTitle: 例外は型の先頭に、メッセージは message の先頭に付け、二重にしない', () => {
	const ex = exceptionEvent('TypeError', 'Failed to fetch (misskey.io)');
	assert.equal(prefixTitle(ex, 'network'), true);
	prefixTitle(ex, 'network');
	assert.equal(ex.exception.values[0].type, '[通信] TypeError');
	const msg = { message: '同梱されていないサーバーのバージョン: 2026.12.0' };
	prefixTitle(msg, 'version-mismatch');
	assert.equal(msg.message, '[版の不一致] 同梱されていないサーバーのバージョン: 2026.12.0');
	const boot = { message: 'frontend の起動に失敗（その他）: io' };
	prefixTitle(boot, 'boot-error');
	assert.equal(boot.message, '[起動] frontend の起動に失敗（その他）: io');
	const log = { logentry: { message: 'hello %s', params: ['x'] } };
	prefixTitle(log, 'test');
	assert.equal(log.logentry.message, '[テスト] hello %s');
	assert.equal(prefixTitle({ message: 'x' }, 'unknown-kind'), false);
	assert.equal(prefixTitle({}, 'screen'), false);
});

test('hasExplicitFingerprint: 明示した fingerprint だけ true', () => {
	assert.equal(hasExplicitFingerprint({ fingerprint: ['network', 'misskey.io', 'io'] }), true);
	assert.equal(hasExplicitFingerprint({ fingerprint: ['{{ default }}'] }), false);
	assert.equal(hasExplicitFingerprint({ fingerprint: [] }), false);
	assert.equal(hasExplicitFingerprint({}), false);
});

test('isMinifiedName: 3 文字以下の識別子だけ', () => {
	for (const name of ['le', 'oe', '_e', '$', 'Ab1']) assert.equal(isMinifiedName(name), true, name);
	for (const name of ['Error', 'TypeError', '404', 'a b', '', undefined]) assert.equal(isMinifiedName(name), false, String(name));
});

test('describeNonErrorValue: 値そのものを入れず、型とキーの一覧だけを書く', () => {
	assert.deepEqual(describeNonErrorValue(null), { label: 'null', key: 'null' });
	assert.deepEqual(describeNonErrorValue(undefined), { label: 'undefined', key: 'undefined' });
	assert.deepEqual(describeNonErrorValue('token-AbCdEf0123456789'), { label: '文字列（22 文字）', key: 'string' });
	assert.deepEqual(describeNonErrorValue(42), { label: 'number', key: 'number' });
	assert.deepEqual(describeNonErrorValue([1, 2]), { label: '配列（2 件）', key: 'array' });
	assert.deepEqual(
		describeNonErrorValue({ message: 'secret', code: 'X', AbCdEf0123456789xyz: 1, '9abc123def': 2 }),
		{ label: 'オブジェクト（キー: code, message ほか 2 件）', key: 'object:Object:code,message' },
	);
	assert.deepEqual(describeNonErrorValue({}), { label: 'オブジェクト（キーなし）', key: 'object:Object:' });
	class NoteDraft { constructor() { this.a = 1; } }
	assert.equal(describeNonErrorValue(new NoteDraft()).label, 'NoteDraft（キー: a）');
	class le { constructor() { this.a = 1; } }
	assert.equal(describeNonErrorValue(new le()).label, 'オブジェクト（キー: a）');
	const ev = { type: 'error', target: {}, preventDefault() {} };
	assert.deepEqual(describeNonErrorValue(ev), { label: 'Event（type: error）', key: 'event:Event:error' });
});

test('rewriteMeaninglessTitle: Error でない値は型・キーと variant の題名にし、値の写しを消す', () => {
	const event = exceptionEvent('Error', 'Object captured as promise rejection with keys: code, secret', {
		synthetic: true,
		frames: [frame('app:///sentry.js', null, false), frame('app:///sentry.js', 'le', false)],
		message: 'raw',
		extra: { __serialized__: { secret: 'tok' } },
	});
	const reason = { code: 'X', secret: 'tok' };
	assert.equal(rewriteMeaninglessTitle(event, reason, { variant: 'mistems' }), 'non-error');
	const ex = event.exception.values[0];
	assert.equal(ex.type, 'Error でない値');
	assert.equal(ex.value, 'オブジェクト（キー: code, secret）・mistems');
	assert.equal('synthetic' in ex.mechanism, false);
	assert.equal(ex.stacktrace, undefined);
	assert.equal(event.message, undefined);
	assert.equal(event.extra.__serialized__, undefined);
	assert.deepEqual(event.fingerprint, ['non-error', 'object:Object:code,secret', 'mistems']);
	assert.equal(JSON.stringify(event).includes('tok'), false);
});

test('rewriteMeaninglessTitle: 文字列・null で reject されたときも値を出さない', () => {
	const str = exceptionEvent('UnhandledRejection', 'Non-Error promise rejection captured with value: secret-value');
	assert.equal(rewriteMeaninglessTitle(str, 'secret-value', { variant: 'io' }), 'non-error');
	assert.equal(str.exception.values[0].value, '文字列（12 文字）・io');
	assert.deepEqual(str.fingerprint, ['non-error', 'string', 'io']);
	const nul = exceptionEvent('UnhandledRejection', 'Non-Error promise rejection captured with value: null');
	rewriteMeaninglessTitle(nul, null, {});
	assert.equal(nul.exception.values[0].value, 'null・variant なし');
	const undef = exceptionEvent('UnhandledRejection', 'Non-Error promise rejection captured with value: undefined');
	assert.equal(rewriteMeaninglessTitle(undef, undefined, { variant: 'io', hasReason: true }), 'non-error');
	// 元の値が渡らないときは synthetic で判定する
	const noHint = exceptionEvent('Error', 'x', { synthetic: true });
	assert.equal(rewriteMeaninglessTitle(noHint, undefined, { variant: 'io' }), 'non-error');
	assert.equal(rewriteMeaninglessTitle(exceptionEvent('Error', 'boom'), undefined, { variant: 'io' }), null);
});

test('rewriteMeaninglessTitle: null・undefined の reject は variant で issue を分けない（MISSRIRICA-5F と 4N）', () => {
	for (const variant of ['io', '2026.11.1']) {
		const nul = exceptionEvent('UnhandledRejection', 'Non-Error promise rejection captured with value: null');
		assert.equal(rewriteMeaninglessTitle(nul, null, { variant, hasReason: true }), 'non-error');
		assert.deepEqual(nul.fingerprint, ['non-error', 'null']);
		// 題名には variant を残す（タグにも残る）
		assert.equal(nul.exception.values[0].value, `null・${variant}`);
		const undef = exceptionEvent('UnhandledRejection', 'Non-Error promise rejection captured with value: undefined');
		assert.equal(rewriteMeaninglessTitle(undef, undefined, { variant, hasReason: true }), 'non-error');
		assert.deepEqual(undef.fingerprint, ['non-error', 'undefined']);
	}
	// ほかの値は今までどおり variant で分ける
	const str = exceptionEvent('UnhandledRejection', 'x');
	rewriteMeaninglessTitle(str, 'x', { variant: 'io' });
	assert.deepEqual(str.fingerprint, ['non-error', 'string', 'io']);
	const obj = exceptionEvent('UnhandledRejection', 'x');
	rewriteMeaninglessTitle(obj, { code: 1 }, { variant: 'io' });
	assert.deepEqual(obj.fingerprint, ['non-error', 'object:Object:code', 'io']);
	const num = exceptionEvent('UnhandledRejection', 'x');
	rewriteMeaninglessTitle(num, 0, { variant: 'io' });
	assert.deepEqual(num.fingerprint, ['non-error', 'number', 'io']);
	// 元の値が渡らない（synthetic で判定した）ときは値が分からないので variant で分ける
	const noHint = exceptionEvent('Error', 'x', { synthetic: true });
	rewriteMeaninglessTitle(noHint, undefined, { variant: 'io' });
	assert.deepEqual(noHint.fingerprint, ['non-error', 'undefined', 'io']);
});

test('rewriteMeaninglessTitle: 圧縮後の名前の型・値を作り直す（ふつうの Error はそのまま）', () => {
	const typeEv = exceptionEvent('le', 'Request failed');
	assert.equal(rewriteMeaninglessTitle(typeEv, new Error('Request failed'), { variant: 'mistems' }), 'minified-type');
	assert.equal(typeEv.exception.values[0].type, '名前が圧縮された例外');
	assert.equal(typeEv.exception.values[0].value, 'Request failed・mistems');
	assert.equal(typeEv.fingerprint, undefined);
	const both = exceptionEvent('oe', 'le');
	rewriteMeaninglessTitle(both, new Error('le'), { variant: 'io' });
	assert.equal(both.exception.values[0].value, 'メッセージなし・io');
	const valueEv = exceptionEvent('Error', 'le');
	assert.equal(rewriteMeaninglessTitle(valueEv, new Error('le'), { variant: 'io' }), 'minified-value');
	assert.equal(valueEv.exception.values[0].type, 'Error');
	assert.equal(valueEv.exception.values[0].value, '意味のないメッセージ「le」・io');
	const normal = exceptionEvent('TypeError', "Cannot read properties of undefined (reading 'filter')");
	assert.equal(rewriteMeaninglessTitle(normal, new TypeError('x'), { variant: 'io' }), null);
	assert.equal(normal.exception.values[0].type, 'TypeError');
	assert.equal(rewriteMeaninglessTitle({ message: 'hello' }, 'hello', {}), null);
});

test('adjustInAppFrames: シェルの fetch の包みと Sentry を外し、Misskey のコードを in_app にする', () => {
	// MISSRIRICA-2Q の形（古い順）
	const event = exceptionEvent('TypeError', 'Failed to fetch (misskey.systems)', {
		frames: [
			frame('app:///vite/2026.11.1/ja-JP/a.js', 'misskeyApi', false),
			frame('app:///launcher.js', 'window.fetch'),
			frame('app:///sentry.js', null),
			frame('app:///launcher.js', 'window.fetch'),
		],
	});
	adjustInAppFrames(event);
	assert.deepEqual(event.exception.values[0].stacktrace.frames.map((f) => f.in_app), [true, false, false, false]);
	assert.equal(topInAppFrame(event).function, 'misskeyApi');
	// シェル自身の関数（fetch の包みでない）は in_app のまま
	const shell = exceptionEvent('TypeError', 'x', { frames: [frame('app:///launcher.js', 'bootApp')] });
	adjustInAppFrames(shell);
	assert.equal(shell.exception.values[0].stacktrace.frames[0].in_app, true);
});

test('adjustInAppFrames: 通信の失敗では Misskey のコードより上のシェルのフレームを全部外す（MISSRIRICA-1Q の形）', () => {
	const frames = () => [
		frame('app:///sentry.js', 'i'),
		frame('app:///vite/io/ja-JP/b.js', 'n'),
		frame('app:///launcher.js', null),
	];
	const network = exceptionEvent('TypeError', 'Load failed (misskey.io)', { frames: frames() });
	adjustInAppFrames(network, { network: true });
	assert.deepEqual(network.exception.values[0].stacktrace.frames.map((f) => f.in_app), [false, true, false]);
	const other = exceptionEvent('TypeError', 'x', { frames: frames() });
	adjustInAppFrames(other);
	assert.deepEqual(other.exception.values[0].stacktrace.frames.map((f) => f.in_app), [false, true, true]);
	// Misskey のコードが無いとき（シェルが自分で通信した）はシェルのフレームを残す
	const shellOnly = exceptionEvent('TypeError', 'Load failed', { frames: [frame('app:///launcher.js', 'checkUpdate')] });
	adjustInAppFrames(shellOnly, { network: true });
	assert.equal(shellOnly.exception.values[0].stacktrace.frames[0].in_app, true);
	adjustInAppFrames({});
});

test('classifyKind: プラグインの失敗は native、シェルで起きたものは shell、ほかは screen', () => {
	class CapacitorException extends Error {}
	assert.equal(classifyKind(exceptionEvent('Error', 'x'), new CapacitorException('x')), 'native');
	class Exc extends Error {}
	assert.equal(isCapacitorException(new Exc('x'), Exc), true);
	assert.equal(isCapacitorException(new Error('x'), Exc), false);
	assert.equal(isCapacitorException('x', Exc), false);
	const shell = exceptionEvent('TypeError', 'x', { frames: [frame('app:///vite/io/a.js', 'a'), frame('app:///launcher.js', 'bootApp')] });
	assert.equal(classifyKind(shell, new TypeError('x')), 'shell');
	const screen = exceptionEvent('TypeError', 'x', { frames: [frame('app:///launcher.js', 'bootApp'), frame('app:///vite/io/a.js', 'a')] });
	assert.equal(classifyKind(screen, new TypeError('x')), 'screen');
	assert.equal(classifyKind({}, undefined), 'screen');
});

test('layerOf: 出どころを frontend / shell / native / unknown で返す', () => {
	const viteThenFetch = exceptionEvent('TypeError', 'Failed to fetch', { frames: [
		frame('app:///vite/mistems/ja-JP/a.js', 'misskeyApi'),
		frame('app:///launcher.js', 'window.fetch'),
	] });
	adjustInAppFrames(viteThenFetch, { network: true });
	assert.equal(layerOf(viteThenFetch, 'network'), 'frontend');
	const shellOnly = exceptionEvent('TypeError', 'Failed to fetch', { frames: [
		frame('app:///launcher.js', 'loadCatalog'),
		frame('app:///launcher.js', 'window.fetch'),
	] });
	adjustInAppFrames(shellOnly, { network: true });
	assert.equal(layerOf(shellOnly, 'network'), 'shell');
	const sentryOnly = exceptionEvent('Error', 'x', { frames: [frame('app:///sentry.js', null)] });
	assert.equal(layerOf(sentryOnly, 'screen'), 'unknown');
	assert.equal(layerOf(exceptionEvent('Error', 'x'), 'api'), 'unknown');
	assert.equal(layerOf({ message: 'x' }, 'boot-error'), 'shell');
	assert.equal(layerOf({ message: 'x' }, 'ota'), 'shell');
	assert.equal(layerOf(viteThenFetch, 'native'), 'native');
	const anon = exceptionEvent('TypeError', 'x', { frames: [frame('app:///vite/io/ja-JP/b.js', 'f'), frame('<anonymous>', 'new Promise')] });
	assert.equal(layerOf(anon, 'screen'), 'frontend');
});
