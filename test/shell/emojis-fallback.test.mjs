import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emojisPostFallback } from '../../src/shell/emojis-fallback.js';

test('別オリジンの GET /api/emojis は、クエリを外した POST で取り直す', () => {
	const signal = { aborted: false };
	const r = emojisPostFallback('https://yodangang.express/api/emojis?', { method: 'GET', credentials: 'omit', cache: 'default', signal }, 'capacitor://localhost/');
	assert.equal(r.url, 'https://yodangang.express/api/emojis');
	assert.equal(r.init.method, 'POST');
	assert.equal(r.init.credentials, 'omit');
	assert.equal(r.init.body, '{}');
	assert.equal(r.init.headers['Content-Type'], 'application/json');
	assert.equal(r.init.signal, signal);
});

test('method を省略した fetch も GET とみなす（Android の https://localhost から）', () => {
	const r = emojisPostFallback('https://misskey.example/api/emojis', undefined, 'https://localhost/');
	assert.equal(r.url, 'https://misskey.example/api/emojis');
	assert.equal('signal' in r.init, false);
});

test('POST・ほかのエンドポイント・同じオリジン・解釈できない宛先は対象外', () => {
	assert.equal(emojisPostFallback('https://a.example/api/emojis', { method: 'POST' }, 'capacitor://localhost/'), null);
	assert.equal(emojisPostFallback('https://a.example/api/emoji?name=x', { method: 'GET' }, 'capacitor://localhost/'), null);
	assert.equal(emojisPostFallback('https://a.example/api/emojis/extra', { method: 'GET' }, 'capacitor://localhost/'), null);
	assert.equal(emojisPostFallback('/api/emojis', { method: 'GET' }, 'capacitor://localhost/'), null);
	assert.equal(emojisPostFallback('http://[bad', { method: 'GET' }, 'capacitor://localhost/'), null);
});
