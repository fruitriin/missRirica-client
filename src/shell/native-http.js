// シェルが接続先の Misskey サーバーへ送る JSON の POST（2026-12-04）。
// ネイティブ（iOS・Android）では CapacitorHttp で送る。WebView の fetch は CORS の制約を受け、
// サーバーや前段（Cloudflare など）の応答次第で「Failed to fetch」になることがある
// （misskey.io でアクセストークンのログインが失敗した報告）。CapacitorHttp は CORS の外側で動く。
// Web（開発プレビュー）では従来どおり fetch で送る。
//
// 画面に依存しない部分だけを置き、node --test で確かめる（test/shell/native-http.test.mjs）

/** 通信の名前（エラーの文言に出す）。label が無ければパスを出す */
function describe(label, url) {
	if (label) return label;
	try {
		return new URL(url).pathname;
	} catch {
		return url;
	}
}

/** CapacitorHttp の data は文字列のことがある（502 の HTML など）。JSON でなければ null */
export function parseJsonData(data) {
	if (typeof data !== 'string') return data ?? null;
	try {
		return JSON.parse(data);
	} catch {
		return null;
	}
}

/** 通信そのものの失敗（応答が無い）を表すエラー。どの通信が失敗したかを文言に含める */
export class ShellRequestError extends Error {
	constructor(what, url, cause) {
		let host = '';
		try {
			host = new URL(url).host;
		} catch { /* 無ければ省く */ }
		const reason = cause?.message ?? String(cause);
		super(`${host === '' ? '' : `${host} の `}「${what}」に接続できませんでした。サーバー名とネットワークを確認してください。（${reason}）`);
		this.name = 'ShellRequestError';
		this.cause = cause;
	}
}

/**
 * JSON を POST して { status, json } を返す。応答が無いときは ShellRequestError を投げる
 * @param {object} options
 * @param {string} options.url
 * @param {unknown} [options.body] JSON にして送る本文（undefined なら本文なし）
 * @param {number} [options.timeoutMs]
 * @param {string} [options.label] エラーの文言に出す通信の名前（例: 「アカウントの確認（/api/i）」）
 * @param {object} deps
 * @param {any} [deps.capacitor] window.Capacitor
 * @param {typeof fetch} [deps.fetch]
 * @param {() => Promise<Record<string, string>>} [deps.userAgentHeader] ネイティブで足すヘッダー
 */
export async function postJson({ url, body, timeoutMs = 15_000, label }, deps = {}) {
	const cap = deps.capacitor;
	const http = cap?.Plugins?.CapacitorHttp;
	const what = describe(label, url);
	const native = http != null && typeof cap?.getPlatform === 'function' && cap.getPlatform() !== 'web';
	if (native) {
		let res;
		try {
			const extra = deps.userAgentHeader != null ? await deps.userAgentHeader() : {};
			res = await http.request({
				url,
				method: 'POST',
				headers: { 'Content-Type': 'application/json', ...extra },
				...(body === undefined ? {} : { data: body }),
				connectTimeout: timeoutMs,
				readTimeout: timeoutMs,
			});
		} catch (error) {
			throw new ShellRequestError(what, url, error);
		}
		return { status: res.status, json: parseJsonData(res.data) };
	}
	const doFetch = deps.fetch ?? globalThis.fetch;
	let res;
	try {
		res = await doFetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		throw new ShellRequestError(what, url, error);
	}
	return { status: res.status, json: await res.json().catch(() => null) };
}

/**
 * 通信の失敗の診断（2026-12-05、MISSRIRICA-15・S・7・M）。WebView の fetch が CORS などで丸ごと失敗した
 * サーバーへネイティブで問い合わせた応答を、1 行の手がかりにする。CORS の失敗では WebView から状態が
 * 見えないため、前段（Cloudflare のチャレンジなど）が止めているのか、CORS のヘッダーが無いのかをここで見分ける。
 * 本文は JSON でないときだけ先頭を少し残す（HTML のエラー画面やチャレンジの判別用。JSON の本文は残さない）
 */
export function describeProbeResponse(host, res) {
	const headers = {};
	for (const [key, value] of Object.entries(res?.headers ?? {})) headers[key.toLowerCase()] = String(value);
	const pick = (name) => headers[name] ?? '-';
	const parts = [
		`server=${pick('server')}`,
		`cf-mitigated=${pick('cf-mitigated')}`,
		`acao=${pick('access-control-allow-origin')}`,
		`type=${pick('content-type').split(';')[0]}`,
	];
	let body = '';
	if (typeof res?.data === 'string' && parseJsonData(res.data) == null) {
		body = ` 本文=${res.data.replace(/\s+/g, ' ').trim().slice(0, 80)}`;
	}
	return `診断 ${host}（ネイティブ）→ ${res?.status ?? '?'} ${parts.join(' ')}${body}`;
}

/**
 * ネイティブ（CapacitorHttp）の GET の失敗を、WebView の fetch と同じ「通信そのものの失敗」
 * （`TypeError: Load failed (<ホスト>)`）に包み直す（2026-12-06、MISSRIRICA-37）。
 * シェルが fetch の代わりにネイティブで取る通信（/url・io の /notes/<id>.json）は、失敗がネイティブのエラー
 * （iOS の「The Internet connection appears to be offline.」など）のまま返り、通信失敗の判定
 * （boot-network.js の isNetworkFetchError）に当たらなかった。そのためオフラインの報告を落とすフィルタも
 * [通信] のまとめ方も効かず、未処理の例外として Sentry に届いていた。元のエラーは cause に残す
 * @param {unknown} error
 * @param {string} url
 */
export function asFetchNetworkError(error, url) {
	let host = '';
	try {
		host = new URL(url).host;
	} catch { /* 無ければ省く */ }
	const wrapped = new TypeError(host === '' ? 'Load failed' : `Load failed (${host})`);
	/** @type {any} */ (wrapped).cause = error;
	return wrapped;
}

/**
 * シェルがネイティブで取る GET（launcher.js の nativeGetJson）が失敗したときの扱い（2026-12-07、MISSRIRICA-41・36）。
 *   'summaly'（URL プレビュー /url）… 例外にせず 504 の空の応答を返す。Misskey の MkUrlPreview は応答が !ok なら
 *     「プレビューなし」で静かに終わるので、通信の失敗が未処理の例外として Sentry に届かなくなる
 *   それ以外（io の /notes/<id>.json など）… これまでどおり fetch と同じ通信の失敗（asFetchNetworkError）を投げる
 * @param {string} kind instance-path.js の instanceRewrite の kind
 * @param {unknown} error
 * @param {string} url
 * @returns {Response}
 */
export function nativeGetFailure(kind, error, url) {
	if (kind === 'summaly') return new Response(null, { status: 504 });
	throw asFetchNetworkError(error, url);
}
