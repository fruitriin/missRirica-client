// 同じエラーの報告をページの読み込みごとに数件までにする（src/shell-sentry/repeat-limit.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPEAT_LIMIT, createRepeatLimiter, isRepeatExempt, repeatKey } from '../../src/shell-sentry/repeat-limit.js';

const exceptionEvent = ({ type = 'TypeError', value = 'x', filename = 'app:///vite/io/ja-JP/a.js', lineno = 1, colno = 2, kind = 'screen' } = {}) => ({
	tags: { kind },
	exception: { values: [{ type, value, stacktrace: { frames: [{ filename: 'app:///vite/io/ja-JP/b.js', lineno: 9, in_app: true }, { filename, lineno, colno, in_app: true }] } }] },
});

test('鍵は例外の型・文言・例外の起きた側の in-app のフレーム', () => {
	assert.equal(repeatKey(exceptionEvent()), 'ex|TypeError|x|app:///vite/io/ja-JP/a.js:1:2');
	assert.notEqual(repeatKey(exceptionEvent({ lineno: 3 })), repeatKey(exceptionEvent()));
	assert.notEqual(repeatKey(exceptionEvent({ value: 'y' })), repeatKey(exceptionEvent()));
	assert.equal(repeatKey({ message: 'hello' }), 'msg|hello');
	assert.equal(repeatKey({}), null);
});

test('同じ鍵は上限まで送り、それ以降は送らない', () => {
	const limiter = createRepeatLimiter();
	const allowed = Array.from({ length: REPEAT_LIMIT + 2 }, () => limiter.allow(exceptionEvent()));
	assert.deepEqual(allowed, [...Array(REPEAT_LIMIT).fill(true), false, false]);
	// 新しいページ（新しい数え）では数え直す
	assert.equal(createRepeatLimiter().allow(exceptionEvent()), true);
});

test('起動エラー・版の不一致・テスト送信・フィードバックは数えない', () => {
	for (const kind of ['boot-error', 'version-mismatch', 'test']) assert.equal(isRepeatExempt({ tags: { kind } }), true, kind);
	assert.equal(isRepeatExempt({ type: 'feedback' }), true);
	assert.equal(isRepeatExempt(exceptionEvent()), false);
	const limiter = createRepeatLimiter(1);
	for (let i = 0; i < 4; i++) assert.equal(limiter.allow({ message: 'm', tags: { kind: 'version-mismatch' } }), true);
});

test('異なるエラーが大量に出ても内部 Map の件数が上限を超えない', () => {
	const limiter = createRepeatLimiter(1, 3);
	assert.equal(limiter.allow({ message: 'a' }), true);
	assert.equal(limiter.allow({ message: 'b' }), true);
	assert.equal(limiter.allow({ message: 'c' }), true);
	// 上限 3 に達した状態で 4 件目を入れると最古の 'a' が押し出される
	assert.equal(limiter.allow({ message: 'd' }), true);
	assert.equal(limiter.allow({ message: 'a' }), true);
	assert.equal(limiter.allow({ message: 'c' }), false);
});
