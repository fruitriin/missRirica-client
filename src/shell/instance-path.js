// frontend がルート相対（シェルのオリジン）で叩くサーバーのパスを、接続先インスタンスへ付け替える（2026-12-05）。
//
// standalone 配信では frontend の「自分のオリジン」がシェル（https://localhost / capacitor://localhost）になる。
// API の本流は fork の instance-origin-decouple で接続先へ向くが、次のものはルート相対や config の url
// （= シェルのオリジン）で組まれていて、シェルのオリジンに行ってしまう:
//   - /url?url=…（URL プレビューの summaly プロキシ。CORS ヘッダを返さないので、ネイティブでは CapacitorHttp で取る）
//   - /api/fetch-rss?url=…（RSS のウィジェット・ステータスバーの RSS。statusbar-rss.vue / WidgetRss.vue / WidgetRssTicker.vue）。
//     シェルのオリジンでは index.html が返り、res.json() が SyntaxError になっていた（Sentry MISSRIRICA-1A・1B・1D）
// /api/ はサーバーが CORS（Access-Control-Allow-Origin: *）を返すので、付け替えた先へそのまま fetch する。
// 画面に依存しない判断はここに置き、node --test で確かめる（test/shell/instance-path.test.mjs）。

/**
 * fetch の宛先を見て、接続先へ付け替えるものなら { kind, target } を返す。付け替えないものは null。
 *   kind 'summaly': /url（ネイティブでは CapacitorHttp で取る）
 *   kind 'api': /api/ 以下（付け替えた URL へ fetch する）
 */
export function instanceRewrite(raw, pageHref, instanceUrl) {
	let parsed;
	let page;
	try {
		parsed = new URL(raw, pageHref);
		page = new URL(pageHref);
	} catch {
		return null;
	}
	if (parsed.origin !== page.origin) return null;
	let target;
	try {
		target = new URL(`${parsed.pathname}${parsed.search}`, instanceUrl);
	} catch {
		return null;
	}
	// 接続先がシェルと同じオリジン（Web の開発プレビューでの同居など）なら付け替える意味が無い
	if (target.origin === page.origin) return null;
	if (parsed.pathname === '/url') return { kind: 'summaly', target: target.href };
	if (parsed.pathname.startsWith('/api/')) return { kind: 'api', target: target.href };
	return null;
}
