// サーバーの欄の候補（2026-12-07 オーナー依頼）。
// 同梱のサーバー一覧（src/shell/data/server-list.json。script/fetch-server-list.mjs が
// servers.misskey.ink から取ってコミットしたもの）から、入力に合う候補を並べる。
// 端末からは一覧のサービスに問い合わせない。
//
// 画面に依存しない部分だけをここに置き、node --test で確かめる（test/shell/server-suggest.test.mjs）
//
// 並び（小さいほど上）:
//   1. ホストが完全一致
//   2. ホストの先頭が一致（misskey. → misskey.io）
//   3. ホストのドット区切りのラベルの先頭が一致（io → misskey.io、gamelore → misskey.gamelore.fun）
//   4. サーバー名の先頭が一致（にじ → にじみす.moe。大文字小文字・全角半角は区別しない）
//   5. ホストか名前の途中に含まれる
// 同じ順位の中はユーザー数の多い順。台帳（ログイン済み）のサーバーは、一致すれば順位より先に出す。

export const RANK_EXACT = 1;
export const RANK_HOST_PREFIX = 2;
export const RANK_LABEL_PREFIX = 3;
export const RANK_NAME_PREFIX = 4;
export const RANK_CONTAINS = 5;

export const DEFAULT_SUGGEST_LIMIT = 8;

/** 比べるための形（NFKC で全角英数を半角に、小文字に） */
function fold(text) {
	return String(text ?? '').normalize('NFKC').toLowerCase();
}

/**
 * サーバーの欄の値から、候補を引く語を取り出す。
 * `https://`・末尾の `/` とパス・`@user@host`（`user@host`）の形を扱う。
 * @returns {{ query: string, username: string | null }} query が空なら候補を出さない
 */
export function suggestQueryOf(raw) {
	// スキーム（入力の途中の `https:/` なども）を外す
	let text = String(raw ?? '').normalize('NFKC').trim().replace(/^[a-z][a-z0-9+.-]*:\/*/i, '');
	let username = null;
	const at = text.lastIndexOf('@');
	if (at >= 0) {
		// ユーザー名は大文字小文字を変えずに返す（ユーザー名の欄へ移すため）
		const user = text.slice(0, at).replace(/^@+/, '');
		if (user !== '' && !/[/\s]/.test(user)) username = user;
		text = text.slice(at + 1);
	}
	// パス・クエリ以降を外す
	return { query: fold(text.replace(/[/?#].*$/, '')).trim(), username };
}

/** ホストのラベルの境目（先頭か「.」の直後）から query で始まるか */
function matchesLabelPrefix(host, query) {
	for (let i = host.indexOf('.'); i >= 0; i = host.indexOf('.', i + 1)) {
		if (host.startsWith(query, i + 1)) return true;
	}
	return false;
}

/**
 * 1 件の順位を返す（一致しなければ null）
 * @param {{ h: string, n?: string }} server
 * @param {string} query suggestQueryOf の query（fold 済み）
 */
export function rankServer(server, query) {
	return rankFolded(fold(server.h), fold(server.n ?? ''), query);
}

function rankFolded(host, name, query) {
	if (query === '') return null;
	if (host === query) return RANK_EXACT;
	if (host.startsWith(query)) return RANK_HOST_PREFIX;
	if (matchesLabelPrefix(host, query)) return RANK_LABEL_PREFIX;
	if (name !== '' && name.startsWith(query)) return RANK_NAME_PREFIX;
	if (host.includes(query) || (name !== '' && name.includes(query))) return RANK_CONTAINS;
	return null;
}

// サーバー一覧の NFKC 正規化済みキーを配列参照ごとに 1 回だけ事前計算してキャッシュする（毎打鍵の正規化をゼロにする）
const indexCache = new WeakMap();
function getIndexedServers(servers) {
	if (!Array.isArray(servers)) return [];
	let indexed = indexCache.get(servers);
	if (indexed != null) return indexed;
	indexed = [];
	for (const server of servers) {
		if (typeof server?.h !== 'string') continue;
		const foldedHost = fold(server.h);
		const foldedName = fold(server.n ?? '');
		indexed.push({
			host: server.h,
			foldedHost,
			foldedName,
			name: typeof server.n === 'string' && server.n !== '' ? server.n : server.h,
			users: Number.isFinite(server.u) ? server.u : null,
		});
	}
	indexCache.set(servers, indexed);
	return indexed;
}

/**
 * 候補を並べる。
 * @param {string} raw サーバーの欄の値
 * @param {Array<{ h: string, n?: string, u?: number }>} servers 同梱の一覧（ユーザー数の多い順でなくてもよい）
 * @param {{ known?: Array<{ h: string, n?: string }>, limit?: number }} [options]
 *   known: 台帳（ログイン済み）のサーバー。一覧に無いもの（開発用のサーバーなど）も候補にする
 * @returns {Array<{ host: string, name: string, users: number | null, known: boolean, rank: number }>}
 */
export function suggestServers(raw, servers, options = {}) {
	const { query } = suggestQueryOf(raw);
	if (query === '') return [];
	const limit = options.limit ?? DEFAULT_SUGGEST_LIMIT;
	const knownHosts = new Map();
	for (const k of options.known ?? []) {
		if (typeof k?.h !== 'string' || k.h === '') continue;
		knownHosts.set(fold(k.h), k);
	}
	const seen = new Set();
	const hits = [];
	for (const item of getIndexedServers(servers)) {
		if (seen.has(item.foldedHost)) continue;
		const rank = rankFolded(item.foldedHost, item.foldedName, query);
		if (rank == null) continue;
		seen.add(item.foldedHost);
		hits.push({
			host: item.host,
			name: item.name,
			users: item.users,
			known: knownHosts.has(item.foldedHost),
			rank,
		});
	}
	// 台帳にだけあるサーバー（一覧に無いもの）
	for (const [foldedHost, k] of knownHosts) {
		if (seen.has(foldedHost)) continue;
		const rank = rankFolded(foldedHost, fold(k.n ?? ''), query);
		if (rank == null) continue;
		seen.add(foldedHost);
		hits.push({
			host: k.h,
			name: typeof k.n === 'string' && k.n !== '' ? k.n : k.h,
			users: Number.isFinite(k.u) ? k.u : null,
			known: true,
			rank,
		});
	}
	hits.sort((a, b) => {
		if (a.known !== b.known) return a.known ? -1 : 1;
		if (a.rank !== b.rank) return a.rank - b.rank;
		const ua = a.users ?? -1;
		const ub = b.users ?? -1;
		if (ua !== ub) return ub - ua;
		return a.host.localeCompare(b.host);
	});
	return hits.slice(0, limit);
}

/** 候補に出すユーザー数（1 万以上は「1.2 万」の形） */
export function formatUsers(users) {
	if (!Number.isFinite(users)) return '';
	if (users >= 10_000) {
		const man = users / 10_000;
		return `${man >= 100 ? Math.round(man) : Math.round(man * 10) / 10} 万人`;
	}
	return `${users.toLocaleString('ja-JP')} 人`;
}
