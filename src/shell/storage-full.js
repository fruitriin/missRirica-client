// IndexedDB が使えず localStorage に逃げた Misskey の画面が、localStorage の容量超過で起動できなくなったときの立ち直り
// （2026-12-16、MISSRIRICA-6S・6R）。
//
// 起きたこと: iOS で裏で起動したときに WebKit の IndexedDB が使えず、Misskey の画面の utility/idb-proxy.ts が
// `iset('idb-test')` の失敗で以後の保存を localStorage（キーの頭に `idbfallback::`）に切り替えた。そのあと
// custom-emojis.ts がカスタム絵文字の一覧（17,883 件・3.5MB）を `idbfallback::emojis` に書こうとして
// `QuotaExceededError`（DOMException の code 22）になり、boot.js が SOMETHING_HAPPENED_IN_PROMISE で起動失敗の画面を出した。
// 前面で読み直せば IndexedDB が使えるので、シェルは `idbfallback::` のキーを消して一度だけ読み直す
// （前面にいなければ、前面に戻ったときに読み直す）。
//
// 読み直しのループを防ぐ: idb-lost.js と同じく、読み直した時刻を sessionStorage に残し、読み直したあとのページで
// 同じ時間のうちにまた容量超過で起動できなかったら、もう読み直さない（救済画面を出し、原因 storage-full で報告する）。
// Sentry には、読み直すものは送らず、あきらめたものだけ送る（entry.js → shape-event.js が同じ判定を使う）。
//
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/storage-full.test.mjs）。
// launcher.js・storage-profile.js と Sentry のバンドル（src/shell-sentry/entry.js）から読む

import { IDB_LOST_RELOAD_WINDOW_MS, decideIdbLost } from './idb-lost.js';

/** Misskey の画面（utility/idb-proxy.ts）が IndexedDB の代わりに localStorage に書くときのキーの頭 */
export const IDB_FALLBACK_PREFIX = 'idbfallback::';

/** 読み直した時刻（Date.now()）を残す sessionStorage のキー */
export const STORAGE_FULL_RELOAD_KEY = 'ririca:storageFullReload';

/** 読み直してからこの時間のうちにまた容量超過で起動できなかったら、もう読み直さない（idb-lost.js と同じ） */
export const STORAGE_FULL_RELOAD_WINDOW_MS = IDB_LOST_RELOAD_WINDOW_MS;

// 文字列（Sentry のイベントの値・describeFailure の出力）で見るときの文言。
// WebKit は「QuotaExceededError: The quota has been exceeded.」、Chromium は「… exceeded the quota.」、Firefox は NS_ERROR_DOM_QUOTA_REACHED
const QUOTA_TEXT_RE = /QuotaExceededError|NS_ERROR_DOM_QUOTA_REACHED/;

/**
 * ストレージの容量超過のエラーか。DOMException（name: 'QuotaExceededError'、code 22）・Firefox の古い形（name: NS_ERROR_DOM_QUOTA_REACHED）・
 * 文字列（Sentry のイベントの値）のどれでも見る
 */
export function isQuotaExceededError(error) {
	if (error == null) return false;
	if (typeof error === 'string') return QUOTA_TEXT_RE.test(error);
	if (typeof error !== 'object') return false;
	let name;
	let code;
	try {
		name = error.name;
		code = error.code;
	} catch {
		return false;
	}
	if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
	// DOMException の code 22 は QUOTA_EXCEEDED_ERR。数値の 22 だけを見る（Misskey の API のエラーの code は文字列）
	return code === 22 && (name == null || name === '' || name === 'Error' || name === 'DOMException');
}

/** localStorage（Storage の形のもの）の `idbfallback::` のキーを並べる */
export function listIdbFallbackKeys(storage) {
	const keys = [];
	try {
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key != null && key.startsWith(IDB_FALLBACK_PREFIX)) keys.push(key);
		}
	} catch { /* 読めなければ無いとみなす */ }
	return keys;
}

/**
 * `idbfallback::` のキーを消す。消した件数と、値の文字数の合計を返す（救済画面の詳細と報告に使う）
 * @returns {{ count: number, chars: number }}
 */
export function removeIdbFallbackKeys(storage) {
	let count = 0;
	let chars = 0;
	for (const key of listIdbFallbackKeys(storage)) {
		try {
			chars += storage.getItem(key)?.length ?? 0;
			storage.removeItem(key);
			count += 1;
		} catch { /* 消せないものは残す */ }
	}
	return { count, chars };
}

/** `idbfallback::` のキーの件数と、値の文字数の合計 */
export function measureIdbFallbackKeys(storage) {
	let chars = 0;
	const keys = listIdbFallbackKeys(storage);
	for (const key of keys) {
		try { chars += storage.getItem(key)?.length ?? 0; } catch { /* 読めなければ数えない */ }
	}
	return { count: keys.length, chars };
}

/** sessionStorage に残した読み直しの時刻を読む（無い・壊れていれば null） */
export function readLastStorageFullReload(storage) {
	try {
		const value = Number(storage?.getItem(STORAGE_FULL_RELOAD_KEY));
		return Number.isFinite(value) && value > 0 ? value : null;
	} catch {
		return null;
	}
}

/**
 * 容量超過で読み直すか（判定は idb-lost.js の decideIdbLost と同じ）。
 *   'reload'  — 読み直す（Sentry には送らない）
 *   'give-up' — 読み直したばかりなのにまた出た。読み直さずに救済画面を出す（Sentry に送る）
 * @param {{ now: number, lastReloadAt: number|null, pageStartedAt: number }} state
 */
export function decideStorageFull(state) {
	return decideIdbLost(state);
}

/**
 * 起動中の容量超過で、どうするか（launcher.js の noteBootStorageFull が使う）。
 *   'reload'  — 空きを作れた（idbfallback:: のキーがある、または退避から外せた）ので一度だけ読み直す
 *   'give-up' — 読み直したばかりなのにまた出た。救済画面と報告（原因 storage-full）に任せる
 *   'ignore'  — Misskey の画面の起動中でない・すでに読み直しを決めた・空きを作れる見込みがない（救済画面に任せる）
 * @param {{ booting: boolean, scheduled: boolean, fallbackCount: number, strippedProfiles: number, now: number, lastReloadAt: number|null, pageStartedAt: number }} state
 *   strippedProfiles は退避（ririca:profile:<url>）から idbfallback:: のキーを外せた数（以前の版のシェルが退避に入れたものが容量を埋めていた場合）
 */
export function decideBootStorageFull({ booting, scheduled, fallbackCount, strippedProfiles, now, lastReloadAt, pageStartedAt }) {
	if (!booting || scheduled) return 'ignore';
	if (fallbackCount === 0 && strippedProfiles === 0) return 'ignore';
	return decideStorageFull({ now, lastReloadAt, pageStartedAt });
}

/**
 * このページでシェルが容量超過の読み直しを決めたか（Sentry の beforeSend が、その容量超過のエラーを送らないために見る）。
 * 決めた時刻がこのページの開始より後なら、このページで決めたもの
 */
export function reloadDecidedOnThisPage({ lastReloadAt, pageStartedAt }) {
	return lastReloadAt != null && lastReloadAt >= pageStartedAt;
}

/**
 * 退避（ririca:profile:<url>）の中身から `idbfallback::` のキーを外す。外したら true。
 * 退避の中身は { key: value } の JSON（storage-profile.js の snapshotFrontendStorage）
 */
export function stripIdbFallbackFromProfile(data) {
	if (data == null || typeof data !== 'object') return false;
	let changed = false;
	for (const key of Object.keys(data)) {
		if (key.startsWith(IDB_FALLBACK_PREFIX)) {
			delete data[key];
			changed = true;
		}
	}
	return changed;
}

/**
 * 救済画面の詳細と報告に書く 1 行（大きさは KB。UTF-16 の文字数から見積もる）。
 * dropped は setItem の包み（wrapStorageSetItemForFallback）が書けなかった idbfallback:: の控えを省いた回数と大きさ
 */
export function describeStorageFull({ quotaExceeded, fallback, removed = null, reloaded = false, dropped = null }) {
	const kb = (chars) => Math.round((chars * 2) / 1024);
	const droppedText = dropped != null && dropped.count > 0
		? `書けなかった idbfallback:: の控えを省いた: ${dropped.count} 回・累計 約 ${kb(dropped.chars)} KB`
		: null;
	if (!quotaExceeded) {
		return droppedText == null ? 'localStorage の容量超過: いいえ' : `localStorage の容量超過: 控えだけ / ${droppedText}`;
	}
	const parts = [`localStorage の容量超過: はい（IndexedDB が使えず localStorage が容量超過。idbfallback:: のキー ${fallback.count} 件・約 ${kb(fallback.chars)} KB）`];
	if (removed != null) parts.push(`消したキー ${removed.count} 件`);
	if (droppedText != null) parts.push(droppedText);
	parts.push(`容量超過の読み直しのあと: ${reloaded ? 'はい' : 'いいえ'}`);
	return parts.join(' / ');
}

/**
 * 救済画面で「一時的な保存データ（idbfallback:: の控え）だけを消して開き直す」を主のボタンにするか。
 * 起動中に容量超過の例外を見た（quotaExceeded。classifyBootError が 'storage-full' にするのはこのときだけ）か、
 * 容量超過で読み直したあとの起動（afterReload）のときだけ。
 * idbfallback:: のキーが残っているだけ・控えの書き込みを省いただけ（例外にしていない）では、起動失敗の原因は別にあるので変えない
 * （裏で起動した iOS の端末には控えが残りやすく、通信の失敗などでも主のボタンが変わってしまうため。レビュー M1）
 */
export function preferFallbackOnlyRescue({ quotaExceeded, afterReload }) {
	return quotaExceeded === true || afterReload === true;
}

/**
 * `Storage.prototype.setItem` の包みで、書き込みの失敗を捨ててよいか（2026-12-16、MISSRIRICA-6S・6R）。
 * 捨てるのは、localStorage（target）への `idbfallback::` のキーの書き込みが容量超過で失敗したときだけ。
 * `idbfallback::` は IndexedDB が使えなかった間の控えで、書けなくても画面はメモリ上の値で動く
 * （Misskey の画面の custom-emojis.ts は await しないまま `set('emojis', …)` を呼ぶので、投げると起動失敗になる）。
 * ほかのキー・sessionStorage・容量超過以外のエラーは、今までどおり投げる
 */
export function shouldDropFallbackWrite({ storage, target, key, error }) {
	if (target == null || storage !== target) return false;
	if (!String(key).startsWith(IDB_FALLBACK_PREFIX)) return false;
	return isQuotaExceededError(error);
}

/** 包んだ setItem に付ける印（二重に包まないため） */
const FALLBACK_GUARD_MARK = '__riricaFallbackGuard';

/**
 * Storage の prototype の setItem を包み、`idbfallback::` の控えが容量超過で書けないときは例外を投げずに戻る
 * （shouldDropFallbackWrite）。そのときは同じキーの古い値を消し、onDrop に知らせる。
 * 古い値を消すのは、控えをキャッシュとして扱うため: idb-proxy の利用者は custom-emojis.ts（絵文字の一覧）・pizzax.ts（設定）・
 * get-account-from-id.ts（アカウントの情報）で、どれも IndexedDB が使える起動では IndexedDB の値が正。書けなかった新しい値の代わりに
 * 古い控えが次の IndexedDB の使えない起動で読まれるより、無いほうが（サーバーから取り直す・IndexedDB の値に戻る）よいと判断した
 * `localStorage.setItem = …` への代入は Storage では値の保存になりうるので、prototype に defineProperty で置く。
 * 二重に包まない（包んだ関数に印を付ける）
 * @param {object} proto Storage.prototype（テストでは Storage の形のクラスの prototype）
 * @param {() => object|null} getTarget 包みの対象の localStorage を返す（読めなければ null）
 * @param {(info: { key: string, chars: number, removed: boolean }) => void} onDrop
 * @returns {boolean} 包んだら true
 */
export function wrapStorageSetItemForFallback(proto, getTarget, onDrop) {
	const original = proto?.setItem;
	if (typeof original !== 'function' || original[FALLBACK_GUARD_MARK] === true) return false;
	const removeItem = proto.removeItem;
	const setItem = function setItem(key, value) {
		try {
			return original.call(this, key, value);
		} catch (error) {
			let target = null;
			try { target = getTarget(); } catch { /* 読めなければ包みの対象外 */ }
			if (!shouldDropFallbackWrite({ storage: this, target, key, error })) throw error;
			let removed = false;
			try {
				removeItem.call(this, key);
				removed = true;
			} catch { /* 消せなくても投げない */ }
			try {
				onDrop?.({ key: String(key), chars: value == null ? 0 : String(value).length, removed });
			} catch { /* 知らせられなくても投げない */ }
			return undefined;
		}
	};
	Object.defineProperty(setItem, FALLBACK_GUARD_MARK, { value: true });
	const descriptor = Object.getOwnPropertyDescriptor(proto, 'setItem');
	Object.defineProperty(proto, 'setItem', {
		value: setItem,
		writable: descriptor?.writable ?? true,
		enumerable: descriptor?.enumerable ?? true,
		configurable: descriptor?.configurable ?? true,
	});
	return true;
}
