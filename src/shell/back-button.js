// Android の戻る（ボタン・ジェスチャ）の扱い（2026-12-04）。
//
// Capacitor（@capacitor/app 9）は戻るを OnBackPressedCallback で常に受け取り、リスナーが無ければ
// 「WebView が戻れるなら goBack()、戻れなければ何もしない」。Misskey のタイムライン（WebView の
// 履歴が 1 件）で戻るを押しても何も起きず、アプリが閉じなかった（Pixel 5a・Android 14 で確認）。
// そこで backButton を受けて、次の順に扱う:
//   1. 画像のビューア（MkLightbox。#pswp を pushState して popstate で閉じる）→ history.back()
//   2. Misskey のモーダル・メニュー・ドロワー（共通の背景 ._modalBg）→ 一番上の背景をタップしたことにして閉じる
//   3. 前のページがある → history.back()（Misskey の router が popstate でページを戻す）
//   4. 戻りきった → Android の標準どおりにアプリを離れる。Android 12 以降はタスクを裏に回し
//      （moveTaskToBack。ホームに戻るのと同じで、開き直すと同じ画面から再開する）、
//      11 以前はアクティビティを終える（finish）
//      出典: https://developer.android.com/about/versions/12/behavior-changes-all
//      （Root launcher activities are no longer finished on Back press）
// Riricaメニュー（ランチャ）では履歴をたどらない（同じ文書の URL が変わるだけで画面は戻らないため）。
// 開いている「よくある質問」のパネルがあれば閉じ、無ければアプリを離れる。
// Misskey のトップから Riricaメニューへ戻ることはない（Riricaメニューへはアカウントメニューから）。
// 画面に依存しない判断はここに置き、node --test で確かめる（test/shell/back-button.test.mjs）。

import { closeTopDialog } from './dialog.js';

/** User-Agent から Android のメジャー版を読む（読めなければ null） */
export function androidMajorVersion(userAgent) {
	const match = /Android (\d+)/.exec(String(userAgent ?? ''));
	return match == null ? null : Number(match[1]);
}

/**
 * 戻りきったときにどう離れるか。12 以降（と版が分からないとき）は裏に回す、11 以前は終える。
 * 版が分からないときは状態を残せる方（裏に回す）に倒す
 */
export function leaveAction(androidMajor) {
	return androidMajor != null && androidMajor < 12 ? 'exit' : 'minimize';
}

/**
 * 戻るでどうするかを決める。
 * @param {{ launcherShowing: boolean, launcherDialogOpen: boolean, lightboxOpen: boolean, hasOverlay: boolean, canGoBack: boolean }} state
 * @returns {'close-launcher-dialog' | 'close-overlay' | 'history-back' | 'leave'}
 */
export function decideBackAction(state) {
	if (state.launcherShowing) return state.launcherDialogOpen ? 'close-launcher-dialog' : 'leave';
	if (state.lightboxOpen) return 'history-back';
	if (state.hasOverlay) return 'close-overlay';
	if (state.canGoBack) return 'history-back';
	return 'leave';
}

/** z-index を数で読む（auto などは 0） */
function zIndexOf(el) {
	const z = Number.parseInt(getComputedStyle(el).zIndex, 10);
	return Number.isFinite(z) ? z : 0;
}

/**
 * 表示中の Misskey のモーダル・メニュー・ドロワーのうち一番上の背景（._modalBg）を返す。
 * 同梱のすべての variant がこのクラスを使う（MkModal とドロワーの背景）。
 * z-index が同じなら DOM の後ろのもの（後から開いたもの）を上とみなす
 */
export function findTopOverlay(doc = document) {
	let top = null;
	let topZ = -Infinity;
	for (const el of doc.querySelectorAll('._modalBg')) {
		if (el.getClientRects().length === 0) continue; // v-show で隠れている（閉じたもの）
		const z = zIndexOf(el);
		if (z >= topZ) {
			top = el;
			topZ = z;
		}
	}
	return top;
}

/**
 * Android の戻るを受ける。iOS・Web では何もしない。
 * @param {{ launcherEl: HTMLElement }} options
 */
export async function setupAndroidBackButton({ launcherEl }) {
	try {
		const cap = window.Capacitor;
		if (cap?.getPlatform?.() !== 'android') return;
		const app = cap.Plugins?.App;
		if (app?.addListener == null) return;
		const leave = leaveAction(androidMajorVersion(navigator.userAgent));
		await app.addListener('backButton', ({ canGoBack }) => {
			// シェルの確認・お知らせの表示（dialog.js）が出ていれば、それをキャンセルする（window.confirm と同じ）
			if (closeTopDialog()) return;
			const launcherShowing = launcherEl.isConnected && !launcherEl.hidden;
			const launcherDialog = launcherShowing ? launcherEl.querySelector('dialog[open]') : null;
			const overlay = launcherShowing ? null : findTopOverlay();
			const action = decideBackAction({
				launcherShowing,
				launcherDialogOpen: launcherDialog != null,
				lightboxOpen: location.hash === '#pswp',
				hasOverlay: overlay != null,
				canGoBack: canGoBack === true,
			});
			switch (action) {
				case 'close-launcher-dialog':
					launcherDialog.close();
					break;
				case 'close-overlay':
					// 背景のタップと同じ扱い（閉じ方は各モーダルの本家の動きに任せる）
					overlay.click();
					break;
				case 'history-back':
					window.history.back();
					break;
				default:
					if (leave === 'exit') app.exitApp();
					else app.minimizeApp();
			}
		});
	} catch (error) {
		console.log(`戻るの処理を登録できませんでした: ${String(error)}`);
	}
}
