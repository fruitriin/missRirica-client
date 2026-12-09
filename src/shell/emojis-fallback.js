// 絵文字の一覧（GET /api/emojis）が通信の段階で失敗したら POST で取り直す（2026-12-08、Sentry MISSRIRICA-4P・4N）。
//
// Misskey の frontend は絵文字の一覧をふだん GET で取る（custom-emojis.ts の misskeyApiGet('emojis')。
// 強制の取り直しだけ POST）。yodangang.express は nginx が GET /api/emojis を作り置きのファイル
// （last-modified・etag 付き、3.5MB）で返し、Misskey 本体まで届かないので Access-Control-Allow-Origin が付かない。
// 別オリジンの MissRirica では WebView が応答を捨て（TypeError: Load failed）、起動の Promise が落ちて
// 「読み込みに失敗しました」になる。POST の /api/emojis は Misskey 本体が応答して CORS も付く。
//
// 本家は 2023-01（13.0）から emojis を allowGet にしていて、frontend も GET で取る。GET を受け付けない fork なら
// 405 が返るので、そのときも POST で取り直す（launcher.js の fetch の包み）。
//
// 最初から POST にしないのは、GET なら CDN やブラウザのキャッシュが効き（Misskey は GET の emojis に
// Cache-Control を付ける）、利用者の多いサーバーの負荷を増やさないため。失敗したときだけ取り直す。

/**
 * fetch の宛先 raw と init から、POST で取り直すときの { url, init } を返す。対象外なら null。
 * 対象: ページと別オリジンの、パスが /api/emojis の GET（method 省略も GET）
 */
export function emojisPostFallback(raw, init, pageHref) {
	try {
		const target = new URL(raw, pageHref);
		const page = new URL(pageHref);
		if (`${target.protocol}//${target.host}` === `${page.protocol}//${page.host}`) return null;
		if (target.pathname !== '/api/emojis') return null;
		const method = String(init?.method ?? 'GET').toUpperCase();
		if (method !== 'GET') return null;
		target.search = '';
		target.hash = '';
		return {
			url: target.href,
			init: {
				method: 'POST',
				credentials: 'omit',
				headers: { 'Content-Type': 'application/json' },
				body: '{}',
				...(init?.signal != null ? { signal: init.signal } : {}),
			},
		};
	} catch {
		return null;
	}
}
