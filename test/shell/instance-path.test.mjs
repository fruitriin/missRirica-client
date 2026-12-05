import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instanceRewrite } from '../../src/shell/instance-path.js';

const page = 'https://localhost/notes/abc';
const instance = 'https://mk.example.net';

test('RSS の /api/fetch-rss（ルート相対・config の url 起点）は接続先へ付け替える', () => {
	assert.deepEqual(instanceRewrite('/api/fetch-rss?url=https%3A%2F%2Fa.example%2Ffeed', page, instance), {
		kind: 'api',
		target: 'https://mk.example.net/api/fetch-rss?url=https%3A%2F%2Fa.example%2Ffeed',
	});
	assert.equal(instanceRewrite('https://localhost/api/fetch-rss?url=x', page, instance).target, 'https://mk.example.net/api/fetch-rss?url=x');
	assert.equal(instanceRewrite('capacitor://localhost/api/fetch-rss?url=x', 'capacitor://localhost/', instance).target, 'https://mk.example.net/api/fetch-rss?url=x');
});

test('URL プレビューの /url は summaly として付け替える', () => {
	assert.deepEqual(instanceRewrite('/url?url=https%3A%2F%2Fb.example&lang=ja-JP', page, instance), {
		kind: 'summaly',
		target: 'https://mk.example.net/url?url=https%3A%2F%2Fb.example&lang=ja-JP',
	});
});

test('シェル自身のファイルと別オリジンへの通信は付け替えない', () => {
	assert.equal(instanceRewrite('/ririca-assets.json', page, instance), null);
	assert.equal(instanceRewrite('/vite/2026.11.1/loader/boot.js', page, instance), null);
	assert.equal(instanceRewrite('/apis/x', page, instance), null);
	assert.equal(instanceRewrite('https://mk.example.net/api/meta', page, instance), null);
	assert.equal(instanceRewrite('https://other.example/api/fetch-rss', page, instance), null);
});

test('接続先がシェルと同じオリジンなら付け替えない（Web の開発プレビュー）', () => {
	assert.equal(instanceRewrite('/api/fetch-rss?url=x', 'http://localhost:4780/', 'http://localhost:4780'), null);
});

test('解釈できない引数は付け替えない', () => {
	assert.equal(instanceRewrite('/api/x', 'not a url', instance), null);
	assert.equal(instanceRewrite('/api/x', page, 'not a url'), null);
});
