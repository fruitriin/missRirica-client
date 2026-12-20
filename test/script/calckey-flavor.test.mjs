// script/lib/calckey-flavor.mjs（Calckey 系の variant を作るときの純関数。Plan 0018）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calckeyVersions, rewriteCalckeyBoot } from '../../script/lib/calckey-flavor.mjs';

test('calckeyVersions: 月日のゼロ埋めを外し、SHA の先頭 6 文字を + でつなぐ', () => {
	assert.deepEqual(calckeyVersions('2026.12.19', '350c8c65b4b4a5f94ee48acbd9f7c4c5ab8426ae'), {
		frontendVersion: '2026.12.19+350c8c',
		variantVersion: '2026.12.19-ririca.0+350c8c',
	});
	assert.deepEqual(calckeyVersions('2027.01.05', 'ABCDEF1234'), {
		frontendVersion: '2027.1.5+abcdef',
		variantVersion: '2027.1.5-ririca.0+abcdef',
	});
	assert.throws(() => calckeyVersions('2026-12-19', '350c8c65b4'));
	assert.throws(() => calckeyVersions('2026.12.19', 'dev'));
});

test('rewriteCalckeyBoot: 本体の取得先を /assets/ から /vite/ にする', () => {
	const src = 'const x = 1;\n\tconst importTarget = `/assets/${CLIENT_ENTRY}`;\n\tfetch(importTarget);';
	assert.equal(rewriteCalckeyBoot(src), 'const x = 1;\n\tconst importTarget = `/vite/${CLIENT_ENTRY}`;\n\tfetch(importTarget);');
	assert.throws(() => rewriteCalckeyBoot('const importTarget = `/assets/${ENTRY}`;'));
	assert.throws(() => rewriteCalckeyBoot('const importTarget = `/assets/${CLIENT_ENTRY}`;const importTarget = `/assets/${CLIENT_ENTRY}`;'));
});
