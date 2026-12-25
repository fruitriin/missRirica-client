// Misskey の画面の `localStorage.clear()` で、シェルのキー（ririca:*）まで消えないようにする（2026-12-26）。
//
// 起きたこと: Misskey の画面の signout()（packages/frontend/src/signout.ts）は `localStorage.clear()` を呼ぶ。
// シェルの台帳（ririca:accounts）・サーバーごとの退避（ririca:profile:<url>）・ほかの ririca:* のキーも同じ localStorage に
// あるので、ほかのサーバーのも含めて Riricaメニューのアカウントが全部消えうる。signout は設定のログアウトのほか、起動時の
// refreshCurrentAccount（使用中のアカウントが削除・凍結と判定されたとき）、設定の「その他」、トークンの再生成からも呼ばれる。
//
// 直し方: `Storage.prototype.clear` を包み、localStorage に対する clear では ririca: で始まるキーを残し、それ以外
// （frontend のキー。storage-profile.js の listFrontendKeys と同じ範囲）だけを消す。sessionStorage の clear は今までどおり全部消す。
// fork の signout.ts を直すと全 variant の作り直しになるので、シェルで塞ぐ（storage-full.js の setItem の包みと同じ考え方）。
// シェル自身は localStorage.clear() を呼ばない（保存データの消去〔storage-profile.js の flushInstanceStorage〕もキーを指定して消す）。
// シェルのキーまで全部消す処理を足すときは、この包みを通らないように ririca:* のキーも明示的に消す
//
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/storage-clear.test.mjs）。launcher.js から読む

/** シェルが localStorage に置くキーの頭。これ以外のキーは frontend（Misskey の画面）のもの */
export const SHELL_KEY_PREFIX = 'ririca:';

/** シェルのキーか（frontend の clear で残すキー） */
export function isShellKey(key) {
	return typeof key === 'string' && key.startsWith(SHELL_KEY_PREFIX);
}

/** 包んだ clear に付ける印（二重に包まないため） */
const CLEAR_GUARD_MARK = '__riricaClearGuard';

/**
 * Storage の prototype の clear を包み、localStorage（getTarget() が返すもの）に対する clear では
 * シェルのキー（ririca:*）を残して、ほかのキーだけを消す。ほかの Storage（sessionStorage）は包む前の clear で全部消す。
 * frontend のキーを消している途中で失敗したときは、包む前の clear で全部消してから、控えておいたシェルのキーを書き戻す
 * （frontend が期待する「消える」を優先しつつ、台帳は残す）。キーを並べられないときは、包む前の clear に任せる。
 * `localStorage.clear = …` への代入は Storage では値の保存になりうるので、prototype に defineProperty で置く（setItem の包みと同じ）。
 * 二重に包まない（包んだ関数に印を付ける）
 * @param {object} proto Storage.prototype（テストでは Storage の形のクラスの prototype）
 * @param {() => object|null} getTarget 包みの対象の localStorage を返す（読めなければ null）
 * @param {(info: { removed: number, kept: number, fallback: boolean }) => void} [onClear] 残して消したときに知らせる（fallback は書き戻しで残したとき）
 * @returns {boolean} 包んだら true
 */
export function wrapStorageClearKeepingShellKeys(proto, getTarget, onClear) {
	const original = proto?.clear;
	if (typeof original !== 'function' || original[CLEAR_GUARD_MARK] === true) return false;
	const keyOf = proto.key;
	const getItem = proto.getItem;
	const setItem = proto.setItem;
	const removeItem = proto.removeItem;
	if ([keyOf, getItem, setItem, removeItem].some((fn) => typeof fn !== 'function')) return false;
	const notify = (info) => {
		try { onClear?.(info); } catch { /* 知らせられなくても投げない */ }
	};
	const clear = function clear() {
		let target = null;
		try { target = getTarget(); } catch { /* 読めなければ包みの対象外 */ }
		if (target == null || this !== target) return original.call(this);
		const frontendKeys = [];
		const shellEntries = [];
		try {
			const length = this.length;
			for (let i = 0; i < length; i++) {
				const key = keyOf.call(this, i);
				if (key == null) continue;
				if (isShellKey(key)) shellEntries.push([key, getItem.call(this, key)]);
				else frontendKeys.push(key);
			}
		} catch {
			// キーを並べられなければ、残すものが分からないので今までどおり全部消す
			return original.call(this);
		}
		try {
			// 並べ終えてから消す（消しながら key(i) を読むと順番がずれる）
			for (const key of frontendKeys) removeItem.call(this, key);
		} catch {
			original.call(this);
			let restored = 0;
			for (const [key, value] of shellEntries) {
				if (value == null) continue;
				try {
					setItem.call(this, key, value);
					restored += 1;
				} catch { /* 書き戻せないものは諦める */ }
			}
			notify({ removed: frontendKeys.length, kept: restored, fallback: true });
			return undefined;
		}
		notify({ removed: frontendKeys.length, kept: shellEntries.length, fallback: false });
		return undefined;
	};
	Object.defineProperty(clear, CLEAR_GUARD_MARK, { value: true });
	const descriptor = Object.getOwnPropertyDescriptor(proto, 'clear');
	Object.defineProperty(proto, 'clear', {
		value: clear,
		writable: descriptor?.writable ?? true,
		enumerable: descriptor?.enumerable ?? true,
		configurable: descriptor?.configurable ?? true,
	});
	return true;
}

