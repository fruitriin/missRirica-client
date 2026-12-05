// 別オリジン（接続先サーバー）宛ての通信から Cookie（credentials）を外すかどうかの判定（2026-12-06）。
//
// io（MisskeyIO）の frontend は API を fetch の credentials: 'include' で、ファイルのアップロード
// （utility/drive.ts の uploadFile）を XMLHttpRequest の withCredentials = true で送る。misskey.io の CORS は
// Access-Control-Allow-Origin: * で Access-Control-Allow-Credentials を返さないため、別オリジンの MissRirica
// （capacitor://localhost / https://localhost）からは WebView が応答を捨てる。fetch は TypeError: Load failed
// （Sentry MISSRIRICA-7）、XHR は error イベントになるが、io の uploadFile は onerror を持たないので
// アップロードが「完了しない」まま止まる。Misskey の API はトークン（Authorization ヘッダ・本文の i）で
// 認証するので Cookie は要らない。fetch の包みと XHR の包み（launcher.js）がこの判定を使う。
//
// オリジンは protocol と host で比べる。capacitor: のような特別でないスキームでは URL#origin が "null" になり、
// 同じオリジン同士でも一致しないため。

function originKey(url) {
	return `${url.protocol}//${url.host}`;
}

/**
 * 宛先 raw（相対 URL も可。pageHref を基準に解釈する）がページと別オリジンなら true。
 * 解釈できないときは false（手を出さない）
 */
export function isCrossOrigin(raw, pageHref) {
	try {
		const target = new URL(raw, pageHref);
		const page = new URL(pageHref);
		return originKey(target) !== originKey(page);
	} catch {
		return false;
	}
}
