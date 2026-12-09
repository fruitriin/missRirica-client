// 接続先 URL の正規化・ローカル開発ホスト判定・表示用ホスト名（スクリーンショット用エイリアス対応）。

/** http を許すのはローカル開発ホストだけ（トークンを平文で送らない） */
export function isLocalHostname(hostname) {
	return hostname === 'localhost'
		|| hostname === '127.0.0.1'
		|| hostname === '[::1]' || hostname === '::1'
		|| hostname.endsWith('.localhost')
		|| hostname.endsWith('.test')
		|| hostname.endsWith('.orb.local');
}

export function normalizeInstanceUrl(input) {
	const hasScheme = /^https?:\/\//.test(input);
	let url;
	try {
		url = new URL(hasScheme ? input : `https://${input}`);
		// スキーム無しのローカル開発ホスト（dev1.localhost 等）は http に倒す。
		// dev インスタンスは平文 HTTP で、https のままだと SSL エラーで接続できない
		if (!hasScheme && isLocalHostname(url.hostname)) {
			url = new URL(`http://${input}`);
		}
	} catch {
		throw new Error('サーバーの形式が正しくありません（例: misskey.io）。');
	}
	if (url.protocol === 'http:' && !isLocalHostname(url.hostname)) {
		throw new Error('http:// はローカル開発ホストにのみ使えます。https:// を指定してください。');
	}
	return url.origin;
}

/**
 * 画面に出すサーバーのドメイン。ストアのスクリーンショット用に、開発サーバーのドメイン
 * （dev1.localhost:3080 など）を見栄えのよい名前に差し替えられる（2026-12-03 オーナー要望）。
 * localStorage の ririca:screenshotHostAlias に {"dev1.localhost:3080": "missririca.com"} の形で入れたときだけ効く。
 * 通信やデータには影響しない（表示だけ）
 */
let hostAliasCacheRaw = undefined;
let hostAliasCache = null;

export function displayHost(instanceUrl, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
	let host = '';
	try { host = new URL(instanceUrl).host; } catch { return ''; }
	if (storage == null) return host;
	const raw = storage.getItem('ririca:screenshotHostAlias');
	if (raw !== hostAliasCacheRaw) {
		hostAliasCacheRaw = raw;
		try { hostAliasCache = raw == null ? null : JSON.parse(raw); } catch { hostAliasCache = null; }
	}
	if (hostAliasCache != null && typeof hostAliasCache[host] === 'string') return hostAliasCache[host];
	return host;
}
