import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCrossOrigin } from '../../src/shell/cross-origin-credentials.js';

test('iOS（capacitor://localhost）から接続先のアップロード API は別オリジン', () => {
	assert.equal(isCrossOrigin('https://misskey.io/api/drive/files/create', 'capacitor://localhost/'), true);
});

test('Android（https://localhost）から接続先は別オリジン', () => {
	assert.equal(isCrossOrigin('https://misskey.io/api/drive/files/create', 'https://localhost/notes/abc'), true);
});

test('シェルのオリジン宛て（相対・絶対）は同じオリジン。capacitor: の origin が "null" でも一致とみなす', () => {
	assert.equal(isCrossOrigin('/vite/io/ja-JP/a.js', 'capacitor://localhost/'), false);
	assert.equal(isCrossOrigin('capacitor://localhost/api/x', 'capacitor://localhost/timeline'), false);
	assert.equal(isCrossOrigin('/api/x', 'https://localhost/'), false);
	assert.equal(isCrossOrigin('https://localhost/api/x', 'https://localhost/'), false);
});

test('ポートやスキームが違えば別オリジン', () => {
	assert.equal(isCrossOrigin('http://localhost:3080/api/x', 'http://localhost:4780/'), true);
	assert.equal(isCrossOrigin('http://localhost/api/x', 'https://localhost/'), true);
});

test('解釈できない宛先は手を出さない', () => {
	assert.equal(isCrossOrigin('http://[bad', 'https://localhost/'), false);
	assert.equal(isCrossOrigin('/x', 'not a url'), false);
});
