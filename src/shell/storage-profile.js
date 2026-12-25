// インスタンス別ストレージ分離（localStorage・IndexedDB プロファイル退避・復元・オンボーディング省略・フラッシュ）。
// 全インスタンスが同一オリジンの WebView を共有するため、frontend が使う
// localStorage のキー（ririca:* 以外すべて）と IndexedDB（idb-keyval の keyval-store）を
// インスタンスごとのプロファイルとして退避・復元する。

import { IDB_FALLBACK_PREFIX, stripIdbFallbackFromProfile } from './storage-full.js';
import { isShellKey } from './storage-clear.js';

export const PROFILE_PREFIX = 'ririca:profile:';
export const IDB_MAIN_DB = 'keyval-store';
export const IDB_STORE = 'keyval';
export const IDB_PROFILE_PREFIX = 'ririca-idb-profile::';

// frontend が使う localStorage のキー（ririca:* 以外すべて。Misskey の画面の localStorage.clear() が消す範囲〔storage-clear.js〕と同じ）。消すとき（プロファイルの入れ替え・保存データの消去）はこれを全部消す。
// 退避（snapshotFrontendStorage）と復元（restoreFrontendStorage）では `idbfallback::` のキーを除く（2026-12-16、MISSRIRICA-6S・6R）。
// IndexedDB が使えなかったときに Misskey の画面が localStorage に書いた IndexedDB の代わりのデータで、カスタム絵文字の一覧のように
// 数 MB になりうる。退避に入れると、別のサーバーを使っている間も localStorage を圧迫し続ける。消しても次に IndexedDB を使えたときに取り直される
export function listFrontendKeys() {
	const keys = [];
	for (let i = 0; i < localStorage.length; i++) {
		const key = localStorage.key(i);
		if (key != null && !isShellKey(key)) keys.push(key);
	}
	return keys;
}

export function snapshotFrontendStorage(instanceUrl) {
	const data = {};
	for (const key of listFrontendKeys()) {
		if (!key.startsWith(IDB_FALLBACK_PREFIX)) data[key] = localStorage.getItem(key);
	}
	const profileKey = PROFILE_PREFIX + instanceUrl;
	const serialized = JSON.stringify(data);
	try {
		localStorage.setItem(profileKey, serialized);
	} catch (error) {
		// 容量超過時は他インスタンスのプロファイルを古いもの扱いで消して空ける
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const key = localStorage.key(i);
			if (key == null || !key.startsWith(PROFILE_PREFIX) || key === profileKey) continue;
			localStorage.removeItem(key);
			try {
				localStorage.setItem(profileKey, serialized);
				return;
			} catch { /* まだ足りなければ次を消す */ }
		}
		console.warn('frontend プロファイルの退避に失敗しました（容量超過）', error);
	}
}

export function restoreFrontendStorage(instanceUrl) {
	for (const key of listFrontendKeys()) localStorage.removeItem(key);
	const raw = localStorage.getItem(PROFILE_PREFIX + instanceUrl);
	if (raw == null) return;
	try {
		for (const [key, value] of Object.entries(JSON.parse(raw))) {
			// 以前の退避に入っていた idbfallback:: のキーは戻さない
			if (!key.startsWith(IDB_FALLBACK_PREFIX)) localStorage.setItem(key, value);
		}
	} catch {
		// 壊れたプロファイルは捨てる（素の状態でブートさせる）
		localStorage.removeItem(PROFILE_PREFIX + instanceUrl);
	}
}

/**
 * 退避（ririca:profile:<url>）に残っている `idbfallback::` のキーを外す（以前の版のシェルが退避に入れたもの）。
 * 外した退避の数を返す。localStorage の容量超過で起動できなかったときに、空きを作るために呼ぶ（launcher.js）
 */
export function stripIdbFallbackFromProfiles(storage = localStorage) {
	let stripped = 0;
	const profileKeys = [];
	try {
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key != null && key.startsWith(PROFILE_PREFIX)) profileKeys.push(key);
		}
	} catch {
		return 0;
	}
	for (const key of profileKeys) {
		try {
			const data = JSON.parse(storage.getItem(key) ?? 'null');
			if (!stripIdbFallbackFromProfile(data)) continue;
			storage.setItem(key, JSON.stringify(data));
			stripped += 1;
		} catch { /* 壊れた退避・書けない退避はそのまま */ }
	}
	return stripped;
}

export function idbOpen(name) {
	return new Promise((resolve, reject) => {
		const req = window.indexedDB.open(name, 1);
		req.onupgradeneeded = () => {
			if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
		req.onblocked = () => reject(new Error(`IndexedDB blocked: ${name}`));
	});
}

function idbReadAll(db) {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(IDB_STORE, 'readonly');
		const store = tx.objectStore(IDB_STORE);
		const keysReq = store.getAllKeys();
		const valsReq = store.getAll();
		tx.oncomplete = () => resolve([keysReq.result, valsReq.result]);
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('IndexedDB read aborted'));
	});
}

function idbReplaceAll(db, keys, vals) {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(IDB_STORE, 'readwrite');
		const store = tx.objectStore(IDB_STORE);
		store.clear();
		for (let i = 0; i < keys.length; i++) store.put(vals[i], keys[i]);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
	});
}

// from の中身で to を置き換える（from が無ければ to は空になる = 素の状態）
async function idbCopy(fromName, toName) {
	const from = await idbOpen(fromName);
	let keys = [];
	let vals = [];
	try {
		[keys, vals] = await idbReadAll(from);
	} finally {
		from.close();
	}
	const to = await idbOpen(toName);
	try {
		await idbReplaceAll(to, keys, vals);
	} finally {
		to.close();
	}
}

// keyval-store とプロファイル以外の DB（他ライブラリの残骸等）は従来どおり削除して混線を防ぐ
async function wipeOtherIdbDatabases() {
	try {
		const dbs = (await window.indexedDB.databases?.()) ?? [];
		await Promise.allSettled(dbs
			.filter((d) => d?.name && d.name !== IDB_MAIN_DB && !d.name.startsWith(IDB_PROFILE_PREFIX))
			.map((d) => new Promise((resolve) => {
				const req = window.indexedDB.deleteDatabase(d.name);
				req.onsuccess = req.onerror = req.onblocked = () => resolve();
			})));
	} catch { /* databases() が無い環境では何もしない */ }
}

async function switchIdbProfile(prevInstanceUrl, nextInstanceUrl) {
	if (window.indexedDB?.open == null) return;
	// 他 DB の掃除は keyval-store / プロファイル DB と独立なので並列に走らせる
	const wipePromise = wipeOtherIdbDatabases();
	try {
		if (prevInstanceUrl != null) await idbCopy(IDB_MAIN_DB, IDB_PROFILE_PREFIX + prevInstanceUrl);
	} catch (error) {
		console.warn('IndexedDB プロファイルの退避に失敗しました', error);
	}
	try {
		await idbCopy(IDB_PROFILE_PREFIX + nextInstanceUrl, IDB_MAIN_DB);
	} catch (error) {
		// 復元に失敗したら削除で混線だけは防ぐ（素の状態でブート）
		console.warn('IndexedDB プロファイルの復元に失敗しました', error);
		await new Promise((resolve) => {
			const req = window.indexedDB.deleteDatabase(IDB_MAIN_DB);
			req.onsuccess = req.onerror = req.onblocked = () => resolve();
		});
	}
	await wipePromise;
}

// 初回追加時のオンボーディング省略（オーナー要望 2026-12-02）
const ALL_TIPS = [
	'abuses', 'clips', 'contactFormCategories', 'contactForms', 'deck', 'drive',
	'llmModerationQueue', 'postForm', 'postFormUploader', 'timemachine',
	'tl.global', 'tl.home', 'tl.local', 'tl.social', 'tl.vmimi-relay', 'tl.vmimi-relay-social',
	'uploader', 'userLists',
];

function idbUpdate(db, key, update) {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(IDB_STORE, 'readwrite');
		const store = tx.objectStore(IDB_STORE);
		const req = store.get(key);
		req.onsuccess = () => store.put(update(req.result ?? {}), key);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('IndexedDB update aborted'));
	});
}

export async function skipOnboarding(instanceUrl, account) {
	try {
		const db = await idbOpen(IDB_MAIN_DB);
		try {
			await idbUpdate(db, 'pizzax::base', (state) => ({
				...state,
				tips: { ...(state.tips ?? {}), ...Object.fromEntries(ALL_TIPS.map((t) => [t, true])) },
			}));
			await idbUpdate(db, `pizzax::base::cache::${account.id}`, (cache) => ({ ...cache, accountSetupWizard: -1 }));
		} finally {
			db.close();
		}
	} catch (error) {
		console.warn('ヒントの既読化に失敗しました', error);
	}
	try {
		await fetch(`${instanceUrl}/api/i/registry/set`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ i: account.token, scope: ['client', 'base'], key: 'accountSetupWizard', value: -1 }),
			signal: AbortSignal.timeout(10_000),
		});
	} catch (error) {
		console.warn('初期設定ウィザードの省略に失敗しました', error);
	}
}

// 接続先インスタンスが変わるときにストレージのプロファイルを入れ替える
export async function switchStorageProfile(prevInstanceUrl, nextInstanceUrl) {
	if (prevInstanceUrl === nextInstanceUrl) return;
	if (prevInstanceUrl != null) snapshotFrontendStorage(prevInstanceUrl);
	restoreFrontendStorage(nextInstanceUrl);
	await switchIdbProfile(prevInstanceUrl, nextInstanceUrl);
}

/** 接続先 1 つ分の frontend の保存データ（localStorage・IndexedDB・退避中のプロファイル）を消す */
export async function flushInstanceStorage(instanceUrl) {
	for (const key of listFrontendKeys()) {
		if (key !== 'account') localStorage.removeItem(key);
	}
	localStorage.removeItem(PROFILE_PREFIX + instanceUrl);
	if (window.indexedDB?.deleteDatabase == null) return;
	await Promise.allSettled([IDB_MAIN_DB, IDB_PROFILE_PREFIX + instanceUrl].map((name) => new Promise((resolve) => {
		const req = window.indexedDB.deleteDatabase(name);
		req.onsuccess = req.onerror = req.onblocked = () => resolve();
	})));
}
