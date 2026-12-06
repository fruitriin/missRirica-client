// WebKit の「Connection to Indexed Database server lost」からの立ち直り（2026-12-06、MISSRIRICA-2T）。
// iOS でアプリが長く裏に回っていると、WebKit の IndexedDB のサーバー（別プロセス）が OS に止められ、
// 戻ったあとのページでは IndexedDB を使う処理がすべて
// `UnknownError: Connection to Indexed Database server lost. Refresh the page to try again` で失敗する。
// WebKit の文言どおり、ページを読み直すと直る。シェルはこのエラーを拾ったら一度だけ自動で読み直す
// （前面にいなければ、前面に戻ったときに読み直す）。
//
// 読み直しのループを防ぐ: 読み直した時刻を sessionStorage に残し、読み直したあとのページで
// IDB_LOST_RELOAD_WINDOW_MS 以内に同じエラーが出たら、もう読み直さない（あきらめる）。
// Sentry には、読み直すものは送らず、あきらめたものだけ送る（entry.js → shape-event.js が同じ判定を使う）。
//
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/idb-lost.test.mjs）。
// launcher.js と Sentry のバンドル（src/shell-sentry/entry.js）の両方から読む

/** 読み直した時刻（Date.now()）を残す sessionStorage のキー */
export const IDB_LOST_RELOAD_KEY = 'ririca:idbLostReload';

/** 読み直してからこの時間のうちに同じエラーが出たら、もう読み直さない */
export const IDB_LOST_RELOAD_WINDOW_MS = 5 * 60_000;

// 2 つ目は、接続が切れたあとの WebKit で、IndexedDB の読み出しが
// `UnknownError: Attempt to get a record from database without an in-progress transaction` になるもの
// （2026-12-07、MISSRIRICA-3S・2B。iOS で長く裏に回ったあと。読み直すと直る）。同じ「一度だけ読み直す」に乗せる
const IDB_LOST_RE = /Connection to Indexed Database server lost|Attempt to get a record from database without an in-progress transaction/i;

/**
 * IndexedDB のサーバーとの接続が切れたエラーか。WebKit は DOMException（name: 'UnknownError'）で reject する。
 * Error・DOMException・文字列（Sentry のイベントの値）のどれでも見る
 */
export function isIdbConnectionLost(error) {
	if (error == null) return false;
	if (typeof error === 'string') return IDB_LOST_RE.test(error);
	if (typeof error !== 'object') return false;
	return IDB_LOST_RE.test(String(error.message ?? '')) || IDB_LOST_RE.test(String(error.reason ?? ''));
}

/** sessionStorage に残した読み直しの時刻を読む（無い・壊れていれば null） */
export function readLastIdbReload(storage) {
	try {
		const value = Number(storage?.getItem(IDB_LOST_RELOAD_KEY));
		return Number.isFinite(value) && value > 0 ? value : null;
	} catch {
		return null;
	}
}

/**
 * このエラーで読み直すか。
 *   'reload'  — 読み直す（Sentry には送らない）
 *   'give-up' — 読み直したばかりなのにまた出た。読み直さずにそのまま（Sentry に送る）
 * 読み直しを決めたら、その時点で時刻を残す（同じページで続けて出たエラーは、残した時刻がページの開始より後なので
 * 'reload' のまま。読み直したあとのページでは、残した時刻がページの開始より前になる）
 * @param {{ now: number, lastReloadAt: number|null, pageStartedAt: number }} state
 *   pageStartedAt は performance.timeOrigin（このページを読み込み始めた時刻）
 */
export function decideIdbLost({ now, lastReloadAt, pageStartedAt }) {
	if (lastReloadAt == null) return 'reload';
	if (lastReloadAt >= pageStartedAt) return 'reload';
	return now - lastReloadAt < IDB_LOST_RELOAD_WINDOW_MS ? 'give-up' : 'reload';
}
