// frontend がルート相対（シェルのオリジン）で叩くサーバーのパスを、接続先インスタンスへ付け替える（2026-12-05）。
//
// standalone 配信では frontend の「自分のオリジン」がシェル（https://localhost / capacitor://localhost）になる。
// API の本流は fork の instance-origin-decouple で接続先へ向くが、次のものはルート相対や config の url
// （= シェルのオリジン）で組まれていて、シェルのオリジンに行ってしまう:
//   - /url?url=…（URL プレビューの summaly プロキシ。CORS ヘッダを返さないので、ネイティブでは CapacitorHttp で取る）
//   - /api/fetch-rss?url=…（RSS のウィジェット・ステータスバーの RSS。statusbar-rss.vue / WidgetRss.vue / WidgetRssTicker.vue）。
//     シェルのオリジンでは index.html が返り、res.json() が SyntaxError になっていた（Sentry MISSRIRICA-1A・1B・1D）
//   - /notes/<id>.json（io の TL のリアルタイム更新。io はストリーミングでノートを id だけで受け、本文をこれで取る。
//     MkStreamingNotesTimeline.vue の fetchNoteJson。接続先は 200 を返すが ACAO が無いので、ネイティブでは CapacitorHttp で取る。
//     認証は要らない〔credentials: 'omit' で呼ばれ、サーバーは public・home のノートだけ返す〕）
// /api/ はサーバーが CORS（Access-Control-Allow-Origin: *）を返すので、付け替えた先へそのまま fetch する。
// ただし io の利用状況の報告 POST /api/usage（utility/usage-report.ts）は、misskey.io がプリフライトに 400 を返し
// CORS も無いため毎回 TypeError: Load failed になる（Sentry MISSRIRICA-1Q）。サーバー向けのテレメトリでもあるので
// 送らずに止める（シェルが 204 の空応答を返す）。
// 画面に依存しない判断はここに置き、node --test で確かめる（test/shell/instance-path.test.mjs）。

// 送らずに止めるパス（シェルのオリジン宛てでも、接続先宛てでも）
const BLOCKED_PATHS = new Set(['/api/usage']);

// io の /notes/<id>.json（Misskey のノートの id は英数字）
const NOTE_JSON_RE = /^\/notes\/[0-9a-z]+\.json$/i;

/**
 * fetch の宛先を見て、接続先へ付け替えるものなら { kind, target } を返す。付け替えないものは null。
 *   kind 'local': variant 専用の /client-assets/<file> を /vite/<variant>/client-assets/<file> へ付け替える
 *   kind 'summaly': /url（ネイティブでは CapacitorHttp で取る）
 *   kind 'note-json': /notes/<id>.json（ネイティブでは CapacitorHttp で取る）
 *   kind 'api': /api/ 以下（付け替えた URL へ fetch する）
 *   kind 'blocked': 送らずに止める（target は付け替えたときの宛先。記録用）
 */
export function instanceRewrite(raw, pageHref, instanceUrl, variantClientAssets = null) {
	let parsed;
	let page;
	try {
		parsed = new URL(raw, pageHref);
		page = new URL(pageHref);
	} catch {
		return null;
	}
	if (parsed.origin !== page.origin) {
		// 接続先へ直接送られるテレメトリも止める
		let instanceOrigin = null;
		try { instanceOrigin = new URL(instanceUrl).origin; } catch { /* 解釈できなければ止めない */ }
		if (instanceOrigin != null && parsed.origin === instanceOrigin && BLOCKED_PATHS.has(parsed.pathname)) {
			return { kind: 'blocked', target: parsed.href };
		}
		return null;
	}
	// variant 専用の client-assets（例: juice の GeneralUser-GS.sf2）は同一オリジン内の /vite/<variant>/client-assets/ へ解決する
	if (variantClientAssets != null && typeof variantClientAssets.variant === 'string'
		&& Array.isArray(variantClientAssets.files) && parsed.pathname.startsWith('/client-assets/')) {
		const rel = parsed.pathname.slice('/client-assets/'.length);
		if (variantClientAssets.files.includes(rel)) {
			return {
				kind: 'local',
				target: new URL(`/vite/${variantClientAssets.variant}/client-assets/${rel}${parsed.search}`, pageHref).href,
			};
		}
	}
	let target;
	try {
		target = new URL(`${parsed.pathname}${parsed.search}`, instanceUrl);
	} catch {
		return null;
	}
	// 接続先がシェルと同じオリジン（Web の開発プレビューでの同居など）なら付け替える意味が無い
	if (target.origin === page.origin) return null;
	if (BLOCKED_PATHS.has(parsed.pathname)) return { kind: 'blocked', target: target.href };
	if (parsed.pathname === '/url') return { kind: 'summaly', target: target.href };
	if (NOTE_JSON_RE.test(parsed.pathname)) return { kind: 'note-json', target: target.href };
	if (parsed.pathname.startsWith('/api/')) return { kind: 'api', target: target.href };
	return null;
}
