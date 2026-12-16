import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installAmbientAudioSession, isAudibleMedia, wrapSourceStart, AMBIENT, MEDIA } from '../../src/shell/audio-session.js';

function fakeDoc() {
	const listeners = {};
	return {
		addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
		fire(type, target) { for (const fn of listeners[type] ?? []) fn({ type, target }); },
	};
}
const media = (over = {}) => ({ tagName: 'VIDEO', paused: false, ended: false, muted: false, volume: 1, isConnected: true, ...over });

test('audioSession が無ければ何もしない', () => {
	assert.equal(installAmbientAudioSession({}, fakeDoc()), false);
	assert.equal(installAmbientAudioSession(undefined, fakeDoc()), false);
});

test('ふだんは ambient、音の出る動画の再生中だけ auto、止まれば ambient に戻す', () => {
	const nav = { audioSession: { type: 'auto' } };
	const doc = fakeDoc();
	assert.equal(installAmbientAudioSession(nav, doc), true);
	assert.equal(nav.audioSession.type, AMBIENT);

	const v = media();
	doc.fire('play', v);
	assert.equal(nav.audioSession.type, MEDIA);
	v.paused = true;
	doc.fire('pause', v);
	assert.equal(nav.audioSession.type, AMBIENT);
});

test('消音の自動再生（タイムラインの動画）では ambient のまま。消音を外したら auto', () => {
	const nav = { audioSession: { type: 'auto' } };
	const doc = fakeDoc();
	installAmbientAudioSession(nav, doc);
	const v = media({ muted: true });
	doc.fire('playing', v);
	assert.equal(nav.audioSession.type, AMBIENT);
	v.muted = false;
	doc.fire('volumechange', v);
	assert.equal(nav.audioSession.type, MEDIA);
});

test('2 本再生中に 1 本止めても auto のまま。ページから外れた要素は数えない', () => {
	const nav = { audioSession: { type: 'auto' } };
	const doc = fakeDoc();
	installAmbientAudioSession(nav, doc);
	const a = media({ tagName: 'AUDIO' });
	const b = media();
	doc.fire('play', a);
	doc.fire('play', b);
	a.paused = true;
	doc.fire('pause', a);
	assert.equal(nav.audioSession.type, MEDIA);
	b.isConnected = false;
	doc.fire('pause', a);
	assert.equal(nav.audioSession.type, AMBIENT);
});

test('isAudibleMedia: video・audio 以外や音量 0 は数えない', () => {
	assert.equal(isAudibleMedia({ tagName: 'IMG' }), false);
	assert.equal(isAudibleMedia(media({ volume: 0 })), false);
	assert.equal(isAudibleMedia(media({ ended: true })), false);
	assert.equal(isAudibleMedia(media()), true);
});

test('type を変えられなくても投げない', () => {
	const session = {};
	Object.defineProperty(session, 'type', { get: () => 'auto', set: () => { throw new Error('read only'); }, enumerable: true });
	assert.doesNotThrow(() => installAmbientAudioSession({ audioSession: session }, fakeDoc()));
});

test('再生中の要素がページから外れて止まったとき（イベントが document に届かない）も ambient に戻す', () => {
	const nav = { audioSession: { type: 'auto' } };
	const doc = fakeDoc();
	installAmbientAudioSession(nav, doc);
	const own = {};
	const v = media({ addEventListener(type, fn) { (own[type] ??= []).push(fn); } });
	doc.fire('play', v);
	assert.equal(nav.audioSession.type, MEDIA);
	// ライトボックスを閉じた: 要素が外れ、pause は要素にだけ届く
	v.isConnected = false;
	v.paused = true;
	for (const fn of own.pause ?? []) fn({ type: 'pause', target: v });
	assert.equal(nav.audioSession.type, AMBIENT);
	// 聞き手は 1 回だけ付ける（同じ要素をもう一度再生しても増えない）
	v.isConnected = true;
	v.paused = false;
	doc.fire('play', v);
	assert.equal((own.pause ?? []).length, 1);
});

test('効果音を鳴らす直前に数え直す: イベントを取りこぼして auto のままでも、動画が鳴っていなければ ambient で鳴る', () => {
	const nav = { audioSession: { type: 'auto' } };
	const doc = fakeDoc();
	const els = [];
	doc.querySelectorAll = () => els;
	class Scheduled { start() { return 'started'; } }
	class BufferSource extends Scheduled {}
	const win = { AudioBufferSourceNode: BufferSource };
	installAmbientAudioSession(nav, doc, win);
	const v = media();
	doc.fire('play', v);
	assert.equal(nav.audioSession.type, MEDIA);
	// pause のイベントが届かないまま止まった（取りこぼし）
	v.paused = true;
	assert.equal(nav.audioSession.type, MEDIA);
	assert.equal(new BufferSource().start(0), 'started');
	assert.equal(nav.audioSession.type, AMBIENT);
	// ページで音の出る動画が再生中なら auto のまま（イベントを取りこぼしていても拾う）
	els.push(media());
	new BufferSource().start(0);
	assert.equal(nav.audioSession.type, MEDIA);
});

test('wrapSourceStart: 親の prototype の start を包み、二重には包まない', () => {
	class Scheduled { start(x) { return x; } }
	class BufferSource extends Scheduled {}
	let calls = 0;
	assert.equal(wrapSourceStart({ AudioBufferSourceNode: BufferSource }, () => { calls++; }), true);
	assert.equal(wrapSourceStart({ AudioBufferSourceNode: BufferSource }, () => { calls++; }), false);
	assert.equal(new BufferSource().start(7), 7);
	assert.equal(calls, 1);
	assert.equal(wrapSourceStart({}, () => {}), false);
	// beforeStart が投げても鳴らす
	class S2 { start() { return 'ok'; } }
	wrapSourceStart({ AudioBufferSourceNode: S2 }, () => { throw new Error('x'); });
	assert.equal(new S2().start(), 'ok');
});
