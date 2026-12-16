// iOS で Misskey の効果音が鳴ると、ほかのアプリの音楽（Spotify など）が止まる（2026-12-16 利用者の報告、mk.shrimpia.network）。
// Misskey の画面は効果音を Web Audio（AudioContext、utility/sound.ts）で鳴らす。Safari の WebKit はこれを iOS の「ambient」
// （ほかの音と混ぜる）として扱うので止めないが、MissRirica はアプリの音の種類（AVAudioSession）を設定しておらず、
// iOS の既定（ほかのアプリの音を止める種類）で鳴っていると見ている。
// Audio Session API（navigator.audioSession、WebKit は iOS 16.4 から）で、ふだんは 'ambient' にする。
// 音の出る動画・音声（消音でない <video>・<audio>）の再生中だけ 'auto' に戻す（'ambient' のままだと消音スイッチで動画の音が消える）。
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
 * @param {object} nav navigator（audioSession を持つもの）
 * @param {object} doc document（イベントを capture で受ける）
 * @returns {boolean} 入れたら true（audioSession が無ければ false）
 */
export function installAmbientAudioSession(nav, doc) {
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
	const onMediaEvent = (e) => {
		const el = e.target;
		if (isAudibleMedia(el)) playing.add(el);
		else playing.delete(el);
		apply();
	};
	for (const type of MEDIA_EVENTS) doc.addEventListener(type, onMediaEvent, true);
	apply();
	return true;
}
