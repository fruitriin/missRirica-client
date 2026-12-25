// frontend（fork の ririca/token-signin、accounts.ts の standalone 分岐）が、投稿フォームで別のアカウントとして
// 投稿するときに台帳のトークンを受け取るブリッジの関数（window.__ririca.getAccountToken）の中身（2026-12-25）。
//
// frontend は台帳のトークンを持たない（シェルは今のアカウントのトークンだけを localStorage の account に入れる）。
// そのため、投稿フォームのアカウントの切り替えで選んだアカウントのトークンを、そのときだけシェルから渡す。
// 渡すのは接続中のサーバーのアカウントのトークンだけにする（ほかのサーバーのトークンをそのサーバーの画面に渡さない）。
// 画面に依存しない判断はここに置き、node --test で確かめる（test/shell/account-token.test.mjs）。
// トークンはログ・Sentry・パンくずに出さない。

function originOf(url) {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

/**
 * 台帳の entry の id から、接続中のサーバーのアカウントのトークンを返す。渡せないときは null。
 * @param {Array<{ id: string, instanceUrl: string, account?: { token?: unknown } | null }>} accounts 台帳（loadAccounts()）
 * @param {unknown} id frontend から来た台帳の entry の id
 * @param {string | null | undefined} instanceUrl 接続中のサーバー
 * @returns {string | null}
 */
export function accountTokenFor(accounts, id, instanceUrl) {
	if (typeof id !== 'string' || id === '' || !Array.isArray(accounts)) return null;
	const current = originOf(instanceUrl);
	if (current == null) return null;
	const entry = accounts.find((a) => a?.id === id);
	if (entry == null || originOf(entry.instanceUrl) !== current) return null;
	const token = entry.account?.token;
	return typeof token === 'string' && token !== '' ? token : null;
}
