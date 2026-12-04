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
