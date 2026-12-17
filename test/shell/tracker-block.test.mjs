import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	TRACKER_META_KEYS, installTrackerBlock, isMetaRequest, isTrackerUrl, rewriteMetaResponse,
	sanitizeCachedInstance, stripTrackerMeta, trackerHostOf,
} from '../../src/shell/tracker-block.js';

const { Response } = globalThis;

const PAGE = 'capacitor://localhost/';

test('既知の送り先だけを止める対象にする', () => {
	for (const url of [
		'https://www.googletagmanager.com/gtag/js?id=G-XXXX',
		'https://www.google-analytics.com/g/collect?v=2&tid=G-XXXX',
		'https://region1.google-analytics.com/g/collect',
		'https://analytics.google.com/g/collect',
		'https://stats.g.doubleclick.net/g/collect',
		'https://www.google.com/ccm/collect?x=1',
		'https://www.google.com/g/collect',
		'//www.googletagmanager.com/gtm.js',
	]) assert.equal(isTrackerUrl(url, PAGE), true, url);
	for (const url of [
		'https://misskey.io/api/meta',
		'https://www.google.com/search?q=misskey',
		'https://fonts.googleapis.com/css2',
		'https://notgoogletagmanager.com/gtag/js',
		'https://googletagmanager.com.example.org/',
		'/api/usage',
		'data:image/gif;base64,R0lGOD',
		'',
		null,
		'::::',
	]) assert.equal(isTrackerUrl(url, PAGE), false, String(url));
});

test('記録用のホスト名はクエリを含めない', () => {
	assert.equal(trackerHostOf('https://www.google-analytics.com/g/collect?cid=123&uid=abc', PAGE), 'www.google-analytics.com');
	assert.equal(trackerHostOf('::::', 'nope'), '?');
});

test('meta のトラッキングの設定を null にし、元のオブジェクトは変えない', () => {
	const meta = { name: 'x', googleAnalyticsMeasurementId: 'G-1', googleAnalyticsId: 'UA-1', sentryForFrontend: { options: { dsn: 'https://k@o.ingest.sentry.io/1' } } };
	const { changed, value } = stripTrackerMeta(meta);
	assert.equal(changed, true);
	for (const k of TRACKER_META_KEYS) assert.equal(value[k], null);
	assert.equal(value.name, 'x');
	assert.equal(meta.googleAnalyticsMeasurementId, 'G-1');
	assert.deepEqual(stripTrackerMeta({ name: 'x', googleAnalyticsMeasurementId: null }), { changed: false, value: { name: 'x', googleAnalyticsMeasurementId: null } });
	assert.equal(stripTrackerMeta(null).changed, false);
	assert.equal(stripTrackerMeta([1]).changed, false);
});

test('別オリジンの /api/meta だけを書き換えの対象にする', () => {
	assert.equal(isMetaRequest('https://misskey.io/api/meta', PAGE), true);
	assert.equal(isMetaRequest({ url: 'https://misskey.io/api/meta' }, PAGE), true);
	assert.equal(isMetaRequest('https://misskey.io/api/meta/', PAGE), true);
	assert.equal(isMetaRequest('https://misskey.io/api/i', PAGE), false);
	assert.equal(isMetaRequest('/api/meta', 'https://localhost/'), false);
	assert.equal(isMetaRequest('::::', 'nope'), false);
});

test('/api/meta の応答から設定を外す。JSON でない・失敗の応答は元のまま', async () => {
	const res = new Response(JSON.stringify({ name: 'x', googleAnalyticsMeasurementId: 'G-1' }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
	const out = await rewriteMetaResponse(res);
	assert.notEqual(out, res);
	assert.equal(out.status, 200);
	assert.deepEqual(await out.json(), { name: 'x', googleAnalyticsMeasurementId: null });

	const clean = new Response(JSON.stringify({ name: 'x' }), { headers: { 'Content-Type': 'application/json' } });
	assert.equal(await rewriteMetaResponse(clean), clean);
	const html = new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
	assert.equal(await rewriteMetaResponse(html), html);
	const broken = new Response('{', { headers: { 'Content-Type': 'application/json' } });
	assert.equal(await rewriteMetaResponse(broken), broken);
	const err = new Response(JSON.stringify({ googleAnalyticsId: 'x' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
	assert.equal(await rewriteMetaResponse(err), err);
});

function memoryStorage(init = {}) {
	const m = new Map(Object.entries(init));
	return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

test('控えた instance からも設定を外す。壊れた控えは触らない', () => {
	const s = memoryStorage({ instance: JSON.stringify({ name: 'x', googleAnalyticsId: 'G-1' }) });
	assert.equal(sanitizeCachedInstance(s), true);
	assert.deepEqual(JSON.parse(s.map.get('instance')), { name: 'x', googleAnalyticsId: null });
	assert.equal(sanitizeCachedInstance(s), false);
	assert.equal(sanitizeCachedInstance(memoryStorage({ instance: '{' })), false);
	assert.equal(sanitizeCachedInstance(memoryStorage()), false);
	assert.equal(sanitizeCachedInstance(null), false);
});

// ---- installTrackerBlock（DOM を模した最小の window） ----

class FakeEventTarget {
	constructor() { this.listeners = {}; }
	addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
	dispatchEvent(e) {
		for (const fn of this.listeners[e.type] ?? []) fn(e);
		const h = this[`on${e.type}`];
		if (typeof h === 'function') h(e);
		return true;
	}
}

function fakeWindow() {
	const calls = { fetch: [], beacon: [], xhrSend: [], inserted: [], srcSet: [], attrs: [] };
	class Node extends FakeEventTarget {
		appendChild(n) { calls.inserted.push(n); return n; }
		insertBefore(n) { calls.inserted.push(n); return n; }
	}
	class Element extends Node {
		constructor(tagName) { super(); this.nodeType = 1; this.tagName = tagName; this.localName = tagName.toLowerCase(); this.attrs = {}; }
		getAttribute(k) { return this.attrs[k] ?? null; }
		setAttribute(k, v) { calls.attrs.push([k, v]); this.attrs[k] = v; }
		append(...ns) { calls.inserted.push(...ns); }
		prepend(...ns) { calls.inserted.push(...ns); }
	}
	const mkSrc = (Ctor) => Object.defineProperty(Ctor.prototype, 'src', {
		configurable: true,
		enumerable: true,
		get() { return this.attrs.src ?? ''; },
		set(v) { calls.srcSet.push(v); this.attrs.src = v; },
	});
	class HTMLImageElement extends Element { constructor() { super('IMG'); } }
	class HTMLScriptElement extends Element { constructor() { super('SCRIPT'); } }
	class HTMLIFrameElement extends Element { constructor() { super('IFRAME'); } }
	mkSrc(HTMLImageElement); mkSrc(HTMLScriptElement); mkSrc(HTMLIFrameElement);
	class XMLHttpRequest extends FakeEventTarget {
		open(method, url) { this.url = url; }
		send(body) { calls.xhrSend.push([this.url, body]); }
	}
	class Navigator { sendBeacon(url) { calls.beacon.push(url); return true; } }
	const timers = [];
	const win = {
		location: { href: PAGE },
		fetch: async (input) => {
			calls.fetch.push(typeof input === 'string' ? input : input.url);
			return new Response(JSON.stringify({ name: 'x', googleAnalyticsMeasurementId: 'G-1', sentryForFrontend: { a: 1 } }), { headers: { 'Content-Type': 'application/json' } });
		},
		Response, Event: class { constructor(type) { this.type = type; } },
		Navigator, navigator: new Navigator(), XMLHttpRequest,
		Node, Element, HTMLImageElement, HTMLScriptElement, HTMLIFrameElement,
		setTimeout: (fn) => { timers.push(fn); },
	};
	const flush = () => { while (timers.length) timers.shift()(); };
	return { win, calls, flush };
}

test('fetch: 送り先が対象なら送らずに 204、/api/meta は設定を外し、ほかは元のまま', async () => {
	const { win, calls } = fakeWindow();
	const blocked = [];
	installTrackerBlock(win, (b) => blocked.push(b));
	const r1 = await win.fetch('https://www.google-analytics.com/g/collect?cid=1', { method: 'POST', body: 'x' });
	assert.equal(r1.status, 204);
	assert.deepEqual(calls.fetch, []);
	assert.deepEqual(blocked, [{ kind: 'fetch', host: 'www.google-analytics.com' }]);

	const meta = await (await win.fetch('https://misskey.io/api/meta', { method: 'POST' })).json();
	assert.equal(meta.googleAnalyticsMeasurementId, null);
	assert.equal(meta.sentryForFrontend, null);
	assert.equal(meta.name, 'x');

	const other = await (await win.fetch('https://misskey.io/api/i')).json();
	assert.equal(other.googleAnalyticsMeasurementId, 'G-1');
	assert.deepEqual(calls.fetch, ['https://misskey.io/api/meta', 'https://misskey.io/api/i']);
});

test('sendBeacon: 対象なら送らずに true', () => {
	const { win, calls } = fakeWindow();
	installTrackerBlock(win);
	assert.equal(win.navigator.sendBeacon('https://analytics.google.com/g/collect', 'x'), true);
	assert.deepEqual(calls.beacon, []);
	assert.equal(win.navigator.sendBeacon('https://misskey.io/api/usage', 'x'), true);
	assert.deepEqual(calls.beacon, ['https://misskey.io/api/usage']);
});

test('XHR: 対象なら送らずに 204 で load を出す。ほかは送る', () => {
	const { win, calls, flush } = fakeWindow();
	installTrackerBlock(win);
	const x = new win.XMLHttpRequest();
	let loaded = 0;
	x.onload = () => { loaded++; };
	x.open('POST', 'https://stats.g.doubleclick.net/g/collect');
	x.send('x');
	assert.deepEqual(calls.xhrSend, []);
	flush();
	assert.equal(loaded, 1);
	assert.equal(x.status, 204);
	assert.equal(x.readyState, 4);

	const y = new win.XMLHttpRequest();
	y.open('POST', 'https://misskey.io/api/drive/files/create');
	y.send('b');
	assert.deepEqual(calls.xhrSend, [['https://misskey.io/api/drive/files/create', 'b']]);
	// 同じ XHR を対象外の宛先で開き直したら送り、止めたときの見せかけは残さない
	x.open('GET', 'https://misskey.io/api/meta');
	assert.equal(x.status, undefined);
	x.send(null);
	assert.equal(calls.xhrSend.length, 2);
});

test('script の差し込み: 対象なら差し込まずに load を出す。ほかは差し込む', () => {
	const { win, calls, flush } = fakeWindow();
	const blocked = [];
	installTrackerBlock(win, (b) => blocked.push(b));
	const head = new win.Element('HEAD');
	const gtag = new win.HTMLScriptElement();
	gtag.attrs.src = 'https://www.googletagmanager.com/gtag/js?id=G-1';
	let loaded = 0;
	gtag.onload = () => { loaded++; };
	assert.equal(head.appendChild(gtag), gtag);
	assert.deepEqual(calls.inserted, []);
	flush();
	assert.equal(loaded, 1);
	assert.deepEqual(blocked, [{ kind: 'script', host: 'www.googletagmanager.com' }]);

	const own = new win.HTMLScriptElement();
	own.attrs.src = '/vite/2026.11.1/ja-JP/app.js';
	head.insertBefore(own, null);
	const text = { nodeType: 3 };
	head.append(gtag, text, own);
	assert.deepEqual(calls.inserted, [own, text, own]);
});

test('src の設定・setAttribute: 対象なら入れない（img は差し込まなくても読み込むため）', () => {
	const { win, calls, flush } = fakeWindow();
	installTrackerBlock(win);
	const img = new win.HTMLImageElement();
	let loaded = 0;
	img.onload = () => { loaded++; };
	img.src = 'https://www.google-analytics.com/collect?v=1&cid=1';
	assert.deepEqual(calls.srcSet, []);
	flush();
	assert.equal(loaded, 1);
	img.src = 'https://misskey.io/avatar.png';
	assert.deepEqual(calls.srcSet, ['https://misskey.io/avatar.png']);
	assert.equal(img.src, 'https://misskey.io/avatar.png');

	const frame = new win.HTMLIFrameElement();
	frame.setAttribute('src', 'https://www.googletagmanager.com/ns.html?id=GTM-1');
	frame.setAttribute('title', 'x');
	assert.deepEqual(calls.attrs, [['title', 'x']]);
});

test('二重に包まない', () => {
	const { win } = fakeWindow();
	assert.ok(installTrackerBlock(win).length > 0);
	assert.deepEqual(installTrackerBlock(win), []);
});

test('包むものが無い window でも例外を投げない', () => {
	assert.deepEqual(installTrackerBlock({ location: { href: PAGE } }), []);
});
