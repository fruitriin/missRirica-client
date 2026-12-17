// 不具合の報告先の案内を出す頻度（2026-12-18、オーナーの依頼）。
//
// 案内はアプリの起動 20 回に 1 回出す。数えるのは bootApp（Misskey の画面の起動）だが、bootApp は
// サーバー・アカウントを切り替えるたびのページの読み直しでも動く。そのため、同じ起動のあいだは
// 1 回しか数えない（sessionStorage の印。同じ WebView の中の読み直しでは残り、アプリを終了すると消える）。
// 判断は画面に依存しないのでここに置き、node --test で確かめる（test/shell/launch-count.test.mjs）。

/** 案内を出す間隔（起動の回数） */
export const REPORT_HINT_INTERVAL = 20;

/**
 * 起動の回数を数える。
 * @param {string|null} stored localStorage に残っている回数
 * @param {boolean} countedThisLaunch この起動でもう数えたか（sessionStorage の印）
 * @returns {{ count: number, increment: boolean, show: boolean }}
 *   count は保存する回数、increment は今回数えたか（印を置く・保存する）、show は案内を出すか
 */
export function countLaunch(stored, countedThisLaunch) {
	let count = Number(stored ?? '0');
	if (!Number.isFinite(count) || count < 0) count = 0;
	if (countedThisLaunch) return { count, increment: false, show: false };
	count += 1;
	return { count, increment: true, show: count % REPORT_HINT_INTERVAL === 0 };
}
