// MissRirica の埋め込みの中継ページ（2026-12-06）。デプロイ: embed/ で `npm run deploy`
//
// YouTube の埋め込みは Referer を要求する（無いとエラー 153）。MissRirica のシェルは misskey.io の
// Cloudflare 対策で `<meta name="referrer" content="no-referrer">` を置いており、iOS は文書が
// capacitor://localhost なので WKWebView がそもそも Referer を送らない。そこでシェルは YouTube の
// 埋め込みの src をこの中継ページに書き換え、中継ページが YouTube の iframe を置く。
// YouTube へはこのページの https のオリジンが Referer として届く。
//
// 受け取るのは動画 ID と、YouTube のプレイヤー引数の許可リストだけ。ログを残さず、Cookie も使わない
// （console に何も書かない。wrangler.jsonc で observability も切ってある）。
// 許可リストはシェルの src/shell/embed-relay.js と同じものを持つ（シェル側でも絞ってから送る）。

/** 動画 ID（YouTube の 11 文字の ID） */
export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** 通すプレイヤー引数（https://developers.google.com/youtube/player_parameters） */
export const PLAYER_PARAMS = [
	'autoplay', 'mute', 'start', 'end', 'loop', 'playlist', 'list', 'index', 'controls',
	'cc_load_policy', 'cc_lang_pref', 'hl', 'iv_load_policy', 'rel', 'playsinline', 'fs', 'color', 'disablekb',
];

/** 引数の値（数・言語コード・動画 ID の並び・色名）。これ以外の文字を含むものは捨てる */
const PARAM_VALUE = /^[A-Za-z0-9_.,-]{0,64}$/;

const HOSTS = {
	yt: 'https://www.youtube.com',
	'yt-nocookie': 'https://www.youtube-nocookie.com',
};

/** 許可リストの引数だけを残したクエリ（先頭の ? なし） */
export function filterPlayerParams(searchParams) {
	const out = new URLSearchParams();
	for (const name of PLAYER_PARAMS) {
		const value = searchParams.get(name);
		if (value != null && PARAM_VALUE.test(value)) out.set(name, value);
	}
	return out.toString();
}

/**
 * 中継ページのパス（/yt/embed/<id> か /yt-nocookie/embed/<id>）から、YouTube の埋め込みの URL を作る。
 * 受け付けない形なら null
 */
export function youtubeEmbedUrl(url) {
	const match = /^\/(yt|yt-nocookie)\/embed\/([^/]+)$/.exec(url.pathname);
	if (match == null || !VIDEO_ID.test(match[2])) return null;
	const query = filterPlayerParams(url.searchParams);
	return `${HOSTS[match[1]]}/embed/${match[2]}${query === '' ? '' : `?${query}`}`;
}

function escapeHtml(text) {
	return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function embedPage(src) {
	return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>YouTube</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>
</head>
<body>
<iframe src="${escapeHtml(src)}" title="YouTube" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
</body>
</html>
`;
}

const CSP = [
	"default-src 'none'",
	`frame-src ${HOSTS.yt} ${HOSTS['yt-nocookie']}`,
	"style-src 'unsafe-inline'",
	"base-uri 'none'",
	"form-action 'none'",
].join('; ');

const COMMON_HEADERS = {
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function text(status, body) {
	return new Response(body, { status, headers: { ...COMMON_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export function handle(request) {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return new Response('method not allowed', {
			status: 405,
			headers: { ...COMMON_HEADERS, Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
		});
	}
	const url = new URL(request.url);
	if (url.pathname === '/health') return text(200, 'ok');
	const src = youtubeEmbedUrl(url);
	if (src == null) return text(404, 'not found');
	return new Response(request.method === 'HEAD' ? null : embedPage(src), {
		status: 200,
		headers: {
			...COMMON_HEADERS,
			'Content-Type': 'text/html; charset=utf-8',
			'Content-Security-Policy': CSP,
			// 中身は URL だけで決まるので、端末と Cloudflare に置いておける
			'Cache-Control': 'public, max-age=86400',
		},
	});
}

export default {
	fetch(request) {
		return handle(request);
	},
};
