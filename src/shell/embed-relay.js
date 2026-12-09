// Misskey の画面（variant）の中の YouTube・Twitch の埋め込みを、MissRirica で再生できる形に書き換える
// （2026-12-06、YouTube のエラー 153 の修正）。
//
// YouTube の埋め込みは Referer を要求する。シェルの index.html は misskey.io の Cloudflare 対策で
// `<meta name="referrer" content="no-referrer">` を置いており（外せない）、Misskey の iframe
// （MkYouTubePlayer.vue・MkUrlPreview.vue。referrerpolicy なし）にもこれが効く。iOS は文書が
// capacitor://localhost なので、WKWebView がそもそも Referer を送らない。
// - YouTube（動画 ID が 11 文字のもの）: 自前の中継ページ（embed/ の Worker）に src を書き換える。
//   中継ページの https のオリジンが Referer になるので、iOS・Android の両方で再生できる
// - YouTube（中継の形に合わないもの）: 保険として iframe に referrerpolicy を付ける。Android（https://localhost）
//   では Referer が届いて再生できる。iOS では直らない
// - Twitch: 埋め込みの parent に接続先のホスト名が入っている（frontend の config.ts の hostname）ため、
//   Twitch の CSP（frame-ancestors）で拒まれる。parent=localhost を足すと Android（https://localhost）で再生できる。
//   frame-ancestors はすべての祖先を見るので、iOS（capacitor://localhost）は中継しても直らない
//
// 書き換えは src が入る前（HTMLIFrameElement の src・setAttribute）に行い、YouTube への無駄な読み込みを出さない。
// それ以外の経路（innerHTML など）で入ったものは MutationObserver で拾って入れ直す。
// 判断は純関数に置き、node --test で確かめる（test/shell/embed-relay.test.mjs）。

export const EMBED_RELAY_ORIGIN = 'https://missririca-embed.riinsworkspace.workers.dev';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
// 中継ページ（embed/src/index.js）と同じ許可リスト。動画 ID とこれ以外は中継ページへ送らない
const PLAYER_PARAMS = [
	'autoplay', 'mute', 'start', 'end', 'loop', 'playlist', 'list', 'index', 'controls',
	'cc_load_policy', 'cc_lang_pref', 'hl', 'iv_load_policy', 'rel', 'playsinline', 'fs', 'color', 'disablekb',
];
const PARAM_VALUE = /^[A-Za-z0-9_.,-]{0,64}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const YOUTUBE_NOCOOKIE_HOSTS = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const TWITCH_HOSTS = new Set(['player.twitch.tv', 'clips.twitch.tv']);
export const EMBED_REFERRER_POLICY = 'strict-origin-when-cross-origin';

/**
 * iframe の src を書き換える内容を返す。書き換えないときは null。
 * @param {string} src
 * @param {{ relayOrigin?: string | null }} [options] relayOrigin が null なら YouTube も referrerpolicy だけにする
 * @returns {{ src: string, referrerPolicy?: string } | null}
 */
export function rewriteEmbed(src, { relayOrigin = EMBED_RELAY_ORIGIN } = {}) {
	let url;
	try {
		url = new URL(src);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const host = url.hostname.toLowerCase();
	const nocookie = YOUTUBE_NOCOOKIE_HOSTS.has(host);
	if (nocookie || YOUTUBE_HOSTS.has(host)) {
		const match = /^\/embed\/([^/]+)\/?$/.exec(url.pathname);
		if (match == null) return null;
		if (relayOrigin != null && VIDEO_ID.test(match[1])) {
			const query = new URLSearchParams();
			for (const name of PLAYER_PARAMS) {
				const value = url.searchParams.get(name);
				if (value != null && PARAM_VALUE.test(value)) query.set(name, value);
			}
			const q = query.toString();
			return { src: `${relayOrigin}/${nocookie ? 'yt-nocookie' : 'yt'}/embed/${match[1]}${q === '' ? '' : `?${q}`}` };
		}
		return { src: url.href, referrerPolicy: EMBED_REFERRER_POLICY };
	}
	if (TWITCH_HOSTS.has(host)) {
		if (url.searchParams.getAll('parent').includes('localhost')) return null;
		url.searchParams.append('parent', 'localhost');
		return { src: url.href };
	}
	return null;
}

/**
 * 書き換えを仕込む。src が入る前の経路（プロパティと setAttribute）と、MutationObserver の両方で拾う。
 * 何度呼んでも 1 回だけ仕込む
 */
export function installEmbedRewrite(win = window, options = {}) {
	if (win.__riricaEmbedRewrite === true) return;
	win.__riricaEmbedRewrite = true;
	const IFrame = win.HTMLIFrameElement;
	if (IFrame == null) return;
	const descriptor = Object.getOwnPropertyDescriptor(IFrame.prototype, 'src');
	const originalSetAttribute = IFrame.prototype.setAttribute ?? win.Element.prototype.setAttribute;
	const apply = (iframe, value) => {
		const result = rewriteEmbed(String(value), options);
		if (result == null) return value;
		if (result.referrerPolicy != null) iframe.referrerPolicy = result.referrerPolicy;
		return result.src;
	};
	if (descriptor?.set != null) {
		Object.defineProperty(IFrame.prototype, 'src', {
			...descriptor,
			set(value) {
				descriptor.set.call(this, apply(this, value));
			},
		});
	}
	// Element.prototype 全体ではなく HTMLIFrameElement.prototype だけを包む（Vue の通常要素の setAttribute に介入しない）
	IFrame.prototype.setAttribute = function setAttribute(name, value) {
		if (String(name).toLowerCase() === 'src') {
			return originalSetAttribute.call(this, name, apply(this, value));
		}
		return originalSetAttribute.call(this, name, value);
	};
	// 上の経路を通らずに入った iframe（innerHTML・パーサー）は、入ったあとに入れ直す
	const fix = (iframe) => {
		const current = iframe.getAttribute('src');
		if (current == null) return;
		const result = rewriteEmbed(current, options);
		if (result == null) return;
		if (result.referrerPolicy != null) {
			// 付け済みなら何もしない（入れ直すと読み込みが繰り返される）
			if (iframe.referrerPolicy === result.referrerPolicy) return;
			iframe.referrerPolicy = result.referrerPolicy;
		}
		originalSetAttribute.call(iframe, 'src', result.src);
	};
	const scan = (node) => {
		if (node == null || node.nodeType !== 1) return;
		if (node instanceof IFrame) {
			fix(node);
		} else if (node.childElementCount > 0 && node.querySelectorAll != null) {
			node.querySelectorAll('iframe').forEach(fix);
		}
	};
	const observer = new win.MutationObserver((records) => {
		for (const record of records) {
			if (record.type === 'attributes') {
				if (record.target instanceof IFrame) fix(record.target);
			} else {
				record.addedNodes.forEach(scan);
			}
		}
	});
	observer.observe(win.document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
}
