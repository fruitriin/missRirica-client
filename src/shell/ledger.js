// アカウント台帳（複数サーバー × 複数アカウント）の読み書き・並べ替え・削除・共有シートへのミラー。

import { displayHost } from './host-util.js';
import { IDB_PROFILE_PREFIX, PROFILE_PREFIX } from './storage-profile.js';

export const ACCOUNTS_KEY = 'ririca:accounts';
export const ACTIVE_KEY = 'ririca:activeAccountId';
export const VISITOR_KEY = 'ririca:instanceUrl'; // visitor モードの接続先（sessionStorage。再起動で消える）
export const EXPECT_ACCOUNT_KEY = 'ririca:expectAccountId';

export function isValidEntry(entry) {
	if (entry == null || typeof entry !== 'object') return false;
	if (typeof entry.id !== 'string' || typeof entry.instanceUrl !== 'string') return false;
	if (entry.account == null || typeof entry.account !== 'object' || typeof entry.account.token !== 'string') return false;
	try {
		new URL(entry.instanceUrl);
		return true;
	} catch {
		return false;
	}
}

let accountsCacheRaw = undefined;
let accountsCache = null;

export function loadAccounts() {
	const raw = localStorage.getItem(ACCOUNTS_KEY) ?? '[]';
	if (accountsCache != null && raw === accountsCacheRaw) {
		return accountsCache.map((a) => ({ ...a }));
	}
	try {
		const parsed = JSON.parse(raw);
		// 壊れた要素は捨てる（1件の破損で起動不能にならないように）
		accountsCache = Array.isArray(parsed) ? parsed.filter(isValidEntry) : [];
		accountsCacheRaw = raw;
		return accountsCache.map((a) => ({ ...a }));
	} catch {
		accountsCache = [];
		accountsCacheRaw = raw;
		return [];
	}
}

export function saveAccounts(accounts) {
	const raw = JSON.stringify(accounts);
	localStorage.setItem(ACCOUNTS_KEY, raw);
	accountsCache = accounts.filter(isValidEntry);
	accountsCacheRaw = raw;
	mirrorAccountsForShareSheet(accounts);
}

export function upsertAccountsBatch(entries) {
	if (!Array.isArray(entries) || entries.length === 0) return;
	const accounts = loadAccounts();
	for (const entry of entries) {
		const index = accounts.findIndex((a) => a.id === entry.id);
		if (index >= 0) accounts[index] = entry;
		else accounts.push(entry);
	}
	saveAccounts(accounts);
}

// iOS の共有シート（Share Extension）で送り先を選べるよう、台帳の表示用情報を
// App Group へ写す。トークンは渡さない（拡張は選んで本体を開くだけ）。
// Android 版プラグインは同名の空メソッドなので、ここでは OS 分岐しない
export function mirrorAccountsForShareSheet(accounts) {
	const plugin = window.Capacitor?.Plugins?.RiricaShare;
	if (plugin?.syncAccounts == null) return;
	const mirrored = accounts.map((a) => ({
		id: a.id,
		label: a.name ? `${a.name}（@${a.username}）` : `@${a.username}`,
		host: displayHost(a.instanceUrl),
		avatarUrl: a.avatarUrl ?? undefined,
	}));
	plugin.syncAccounts({ accounts: mirrored }).catch(() => { /* ミラーできなくても本体の動作に影響しない */ });
}

export function upsertAccount(entry) {
	const accounts = loadAccounts();
	const index = accounts.findIndex((a) => a.id === entry.id);
	if (index >= 0) accounts[index] = entry;
	else accounts.push(entry);
	saveAccounts(accounts);
}

// サーバー単位の並べ替え: 台帳を「サーバーの初出順」でグループ化し、指定サーバーの
// グループを delta（-1: 上 / +1: 下）だけ動かして並べ直す。グループ内の順は保つ
export function moveServer(instanceUrl, delta) {
	const accounts = loadAccounts();
	const groups = new Map();
	for (const entry of accounts) {
		if (!groups.has(entry.instanceUrl)) groups.set(entry.instanceUrl, []);
		groups.get(entry.instanceUrl).push(entry);
	}
	const order = [...groups.keys()];
	const from = order.indexOf(instanceUrl);
	const to = from + delta;
	if (from < 0 || to < 0 || to >= order.length) return;
	[order[from], order[to]] = [order[to], order[from]];
	saveAccounts(order.flatMap((url) => groups.get(url)));
}

export function removeAccount(id) {
	const before = loadAccounts();
	const removed = before.find((a) => a.id === id);
	const after = before.filter((a) => a.id !== id);
	saveAccounts(after);
	if (localStorage.getItem(ACTIVE_KEY) === id) {
		localStorage.removeItem(ACTIVE_KEY);
	}
	// この口座でブート済みなら、frontend 側のログイン状態（トークン入り）も残さない
	if (localStorage.getItem(EXPECT_ACCOUNT_KEY) === id) {
		localStorage.removeItem('account');
		localStorage.removeItem(EXPECT_ACCOUNT_KEY);
	}
	// そのサーバーの最後のアカウントを消したら、孤立したプロファイル（localStorage・IDB）も片付ける
	if (removed != null && !after.some((a) => a.instanceUrl === removed.instanceUrl)) {
		localStorage.removeItem(PROFILE_PREFIX + removed.instanceUrl);
		if (window.indexedDB?.deleteDatabase != null) {
			try { window.indexedDB.deleteDatabase(IDB_PROFILE_PREFIX + removed.instanceUrl); } catch { /* 無視 */ }
		}
	}
}

// Phase 1 形式（ririca:instanceUrl + account のみ）からの引き継ぎ
export function migrateLegacy() {
	const legacyInstance = localStorage.getItem(VISITOR_KEY);
	const rawAccount = localStorage.getItem('account');
	if (legacyInstance == null || rawAccount == null || loadAccounts().length > 0) return;
	try {
		const account = JSON.parse(rawAccount);
		if (account?.id == null || account?.token == null) return;
		const entry = toEntry(legacyInstance, account);
		upsertAccount(entry);
		localStorage.setItem(ACTIVE_KEY, entry.id);
		localStorage.removeItem(VISITOR_KEY);
	} catch {
		/* 壊れた旧データは無視する */
	}
}

export function toEntry(instanceUrl, account) {
	return {
		id: `${instanceUrl}#${account.id}`,
		instanceUrl,
		username: account.username,
		name: account.name ?? null,
		avatarUrl: account.avatarUrl ?? null,
		account,
	};
}
