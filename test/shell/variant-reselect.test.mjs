// 自動で選んだ variant の選び直し（src/shell/variant-reselect.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reselectAutoVariants } from '../../src/shell/variant-reselect.js';

const A = 'https://misskey.example';
const B = 'https://other.example';
const entry = (id, instanceUrl, extra = {}) => ({ id, instanceUrl, ...extra });

test('自動で選んだアカウントは、選び直した variant に変える（ほかのサーバーは触らない）', () => {
	const entries = [
		entry('a1', A, { frontendVariant: '2026.11.1' }),
		entry('a2', A, { frontendVariant: '2026.11.1' }),
		entry('b1', B, { frontendVariant: '2026.11.1' }),
	];
	const out = reselectAutoVariants(entries, A, '2024.11.0');
	assert.deepEqual(out.map((e) => [e.id, e.frontendVariant]), [['a1', '2024.11.0'], ['a2', '2024.11.0']]);
	// 元の台帳は書き換えない
	assert.equal(entries[0].frontendVariant, '2026.11.1');
});

test('variant がまだ無いエントリー（Plan 0009 より前の台帳）にも入れる', () => {
	const out = reselectAutoVariants([entry('a1', A)], A, 'mistems');
	assert.deepEqual(out, [{ id: 'a1', instanceUrl: A, frontendVariant: 'mistems' }]);
});

test('すでに同じ variant なら何も変えない', () => {
	assert.deepEqual(reselectAutoVariants([entry('a1', A, { frontendVariant: 'io' })], A, 'io'), []);
});

test('手で選んだサーバーは選び直さない（どれか 1 つでも手動なら、サーバー全体を手動とみなす）', () => {
	const manual = [entry('a1', A, { frontendVariant: 'taiyme', frontendVariantManual: true })];
	assert.deepEqual(reselectAutoVariants(manual, A, '2026.11.1'), []);
	const mixed = [entry('a1', A, { frontendVariant: 'taiyme', frontendVariantManual: true }), entry('a2', A, { frontendVariant: '2026.11.1' })];
	assert.deepEqual(reselectAutoVariants(mixed, A, '2026.10.1'), []);
});

test('選べなかった（取得の失敗・判定できない版）ときは保存済みのまま', () => {
	const entries = [entry('a1', A, { frontendVariant: '2026.11.1' })];
	assert.deepEqual(reselectAutoVariants(entries, A, null), []);
	assert.deepEqual(reselectAutoVariants(entries, A, ''), []);
	assert.deepEqual(reselectAutoVariants(null, A, 'io'), []);
});
