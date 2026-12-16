// iOS で Misskey の効果音が鳴ると、ほかのアプリの音楽（Spotify など）が止まる（2026-12-16 利用者の報告、mk.shrimpia.network）。
// Misskey の画面は効果音を Web Audio（AudioContext、utility/sound.ts）で鳴らす。WebKit は、音を出す動画・音声が無いときは
// Web Audio を iOS の「ambient」（ほかの音と混ぜる）として扱うので、ふだんは止めない。問題は下の「再生したあと」の状態
// （ライトボックスで動画を見たあとなど。Safari・PWA でも起きうるが、MissRirica ではノートの動画を開く機会が多い）。
// Audio Session API（navigator.audioSession、WebKit は iOS 16.4 から）で、ふだんは 'ambient' にする。
// 音の出る動画・音声（消音でない <video>・<audio>）の再生中だけ 'auto' に戻す（'ambient' のままだと消音スイッチで動画の音が消える）。
// 再生が止まったら必ず 'ambient' に戻す。WebKit は 'auto' のとき、音を出して再生した要素が一時停止しても（次の割り込みまで）
// 音の種類を「メディアの再生」のままにする（Now Playing のため）。そのあとの効果音もほかのアプリの音を止めてしまう
// （2026-12-16 オーナーの実機で、ノートの動画をライトボックスで再生したあとから効果音で音楽が止まるようになった）。
// WKWebView でどこまで効くかは iOS の版によるという報告があり、実機で確かめる（効かなければネイティブで AVAudioSession を設定する）。
// navigator.audioSession が無い環境（Android の WebView など）では何もしない

export const AMBIENT = 'ambient';
export const MEDIA = 'auto';

const MEDIA_EVENTS = ['play', 'playing', 'pause', 'ended', 'emptied', 'volumechange'];

/** その要素が今、音を出して再生しているか（消音・一時停止・終了・ページから外れたものは除く） */
export function isAudibleMedia(el) {
	if (el == null) return false;
	const tag = String(el.tagName ?? '').toUpperCase();
	if (tag !== 'VIDEO' && tag !== 'AUDIO') return false;
	if (el.paused || el.ended || el.muted) return false;
	if (typeof el.volume === 'number' && el.volume === 0) return false;
	return el.isConnected !== false;
}

/**
 * 音の種類を 'ambient' にし、音の出る動画・音声の再生中だけ 'auto' にする。
 * 効果音（Web Audio の AudioBufferSourceNode）を鳴らす直前にも、ページの動画・音声を数え直して決め直す。
 * イベントを取りこぼしても（閉じ方・Misskey の画面の作りによらず）、動画が鳴っていなければ効果音は必ず 'ambient' で鳴る。
 * @param {object} nav navigator（audioSession を持つもの）
 * @param {object} doc document（イベントを capture で受ける。querySelectorAll で動画・音声を数え直す）
 * @param {object} [win] window（AudioBufferSourceNode の start を包む。無ければ包まない）
 * @returns {boolean} 入れたら true（audioSession が無ければ false）
 */
export function installAmbientAudioSession(nav, doc, win = null) {
	const session = nav?.audioSession;
	if (session == null || !('type' in session) || doc?.addEventListener == null) return false;
	const playing = new Set();
	const apply = () => {
		for (const el of playing) {
			if (!isAudibleMedia(el)) playing.delete(el);
		}
		const next = playing.size > 0 ? MEDIA : AMBIENT;
		try {
			if (session.type !== next) session.type = next;
		} catch { /* 変えられなければそのまま */ }
	};
	// 再生中の要素がページから外されると（ライトボックスを閉じたときなど）、WebKit は要素を止めて pause を出すが、
	// 外れた要素のイベントは document まで届かない。音を出して再生した要素には、要素そのものにも聞き手を付ける
	const watched = new WeakSet();
	const onMediaEvent = (e) => {
		const el = e.target;
		if (isAudibleMedia(el)) {
			playing.add(el);
			if (!watched.has(el) && typeof el.addEventListener === 'function') {
				watched.add(el);
				for (const type of MEDIA_EVENTS) el.addEventListener(type, onMediaEvent);
			}
		} else {
			playing.delete(el);
		}
		apply();
	};
	for (const type of MEDIA_EVENTS) doc.addEventListener(type, onMediaEvent, true);
	// ページの動画・音声を数え直す（イベントを取りこぼした分を拾い、外れた・止まった要素を落とす）
	const recheck = () => {
		try {
			for (const el of doc.querySelectorAll?.('video, audio') ?? []) {
				if (isAudibleMedia(el)) playing.add(el);
			}
		} catch { /* 数え直せなければイベントの記録だけで決める */ }
		apply();
	};
	wrapSourceStart(win, recheck);
	apply();
	return true;
}

/** 包んだ start に付ける印（二重に包まないため） */
const START_GUARD_MARK = '__riricaAmbientStart';

/**
 * AudioBufferSourceNode の start を包み、鳴らす直前に beforeStart を呼ぶ（音の種類を決め直す）。
 * start は AudioBufferSourceNode.prototype か、その親（AudioScheduledSourceNode.prototype）にある
 */
export function wrapSourceStart(win, beforeStart) {
	let proto = win?.AudioBufferSourceNode?.prototype ?? null;
	while (proto != null && !Object.prototype.hasOwnProperty.call(proto, 'start')) proto = Object.getPrototypeOf(proto);
	const original = proto?.start;
	if (typeof original !== 'function' || original[START_GUARD_MARK] === true) return false;
	const start = function start(...args) {
		try { beforeStart(); } catch { /* 決め直せなくても鳴らす */ }
		return original.apply(this, args);
	};
	Object.defineProperty(start, START_GUARD_MARK, { value: true });
	const descriptor = Object.getOwnPropertyDescriptor(proto, 'start');
	Object.defineProperty(proto, 'start', {
		value: start,
		writable: descriptor?.writable ?? true,
		enumerable: descriptor?.enumerable ?? true,
		configurable: descriptor?.configurable ?? true,
	});
	return true;
}
