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

test('io の /notes/<id>.json は note-json として接続先へ付け替える', () => {
	assert.deepEqual(instanceRewrite('/notes/9x1a2b3c4d.json', page, instance), {
		kind: 'note-json',
		target: 'https://mk.example.net/notes/9x1a2b3c4d.json',
	});
	assert.equal(instanceRewrite('capacitor://localhost/notes/abc123.json', 'capacitor://localhost/', instance).kind, 'note-json');
	// ノートの画面（/notes/<id>）や形の違うパスは付け替えない
	assert.equal(instanceRewrite('/notes/abc123', page, instance), null);
	assert.equal(instanceRewrite('/notes/abc/def.json', page, instance), null);
});

test('io の利用状況の報告 /api/usage は送らずに止める', () => {
	assert.deepEqual(instanceRewrite('/api/usage', page, instance), {
		kind: 'blocked',
		target: 'https://mk.example.net/api/usage',
	});
	// 接続先へ直接送られても止める
	assert.equal(instanceRewrite('https://mk.example.net/api/usage', page, instance).kind, 'blocked');
	// 他の API や、別のサーバーの /api/usage は止めない
	assert.equal(instanceRewrite('/api/usages', page, instance).kind, 'api');
	assert.equal(instanceRewrite('https://other.example/api/usage', page, instance), null);
});

test('variant 専用の client-assets（juice の GeneralUser-GS.sf2 等）は同一オリジン内の /vite/<variant>/client-assets/ へ解決する', () => {
	const juiceAssets = { variant: 'juice', files: ['GeneralUser-GS.sf2'] };
	assert.deepEqual(
		instanceRewrite('/client-assets/GeneralUser-GS.sf2', page, instance, juiceAssets),
		{ kind: 'local', target: 'https://localhost/vite/juice/client-assets/GeneralUser-GS.sf2' },
	);
	assert.deepEqual(
		instanceRewrite('/client-assets/GeneralUser-GS.sf2', 'capacitor://localhost/', instance, juiceAssets),
		{ kind: 'local', target: 'capacitor://localhost/vite/juice/client-assets/GeneralUser-GS.sf2' },
	);
	// 開発プレビュー（同一オリジン）でも variant 専用アセットは解決する
	assert.deepEqual(
		instanceRewrite('/client-assets/GeneralUser-GS.sf2', 'http://localhost:4780/', 'http://localhost:4780', juiceAssets),
		{ kind: 'local', target: 'http://localhost:4780/vite/juice/client-assets/GeneralUser-GS.sf2' },
	);
	// リストに無い共通アセットや他 variant では付け替えない
	assert.equal(instanceRewrite('/client-assets/sounds/flush.mp3', page, instance, juiceAssets), null);
	assert.equal(instanceRewrite('/client-assets/GeneralUser-GS.sf2', page, instance, null), null);
});
