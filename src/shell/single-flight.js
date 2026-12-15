// 非同期の処理を同時に 1 本だけ走らせる包み（node --test で確かめる。test/shell/single-flight.test.mjs）

/**
 * fn を包み、実行中に呼ばれたら新しく走らせずに実行中の Promise を返す。終わったら（成否を問わず）次の呼び出しで走らせ直す
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {() => Promise<T>}
 */
export function singleFlight(fn) {
	let inFlight = null;
	return () => {
		if (inFlight != null) return inFlight;
		let run;
		try {
			run = Promise.resolve(fn());
		} catch (error) {
			run = Promise.reject(error);
		}
		inFlight = run.finally(() => { inFlight = null; });
		return inFlight;
	};
}
