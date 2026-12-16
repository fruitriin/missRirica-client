// 共有を「タイムラインの上の投稿ダイアログ」で開いてよいかの判定（2026-12-16、iOS 実機の報告）。
// 画面の部品に依存しない部分だけを置き、node --test で確かめる（test/shell/share-dialog.test.mjs）。
//
// fork の utility/standalone-share.ts は os.post({ initialText, initialFiles }) で投稿ダイアログを開く。
// 本家の MkPostForm は instant でないとき、開いた直後に localStorage の drafts（キー note:<ユーザー id>）の書きかけで
// 本文・添付・公開範囲などを上書きする（components/MkPostForm.vue の onMounted「書きかけの投稿を復元」）。
// そのため、書きかけが残っているアカウントに写真を共有すると、アップロードは済んでいるのに投稿ダイアログには
// 書きかけ（空のことも多い）が出て、画像が添付されていなかった。
// 書きかけがあるときは、従来の /share ページ（MkPostForm を instant で開くので書きかけを読まず、消しもしない）で開く

const DRAFTS_KEY = 'drafts';

/**
 * 投稿ダイアログを開くと、本家の書きかけの復元が共有の本文・添付を上書きするか。
 * 書きかけの中身が空でも上書きされる（添付が空になる）ので、キーがあるかだけを見る。
 * drafts が無い・読めないときは false（投稿ダイアログで開く）
 * @param {Pick<Storage, 'getItem'>} storage 起動したサーバーの localStorage（プロファイルを入れ替えたあと）
 * @param {string | null | undefined} userId 起動したアカウントのユーザー id
 */
export function draftWouldReplaceShare(storage, userId) {
	if (typeof userId !== 'string' || userId === '') return false;
	let drafts;
	try {
		// getItem そのものが投げる環境もある（ストレージが使えないとき）。共有は受け取り済みなので落とさない
		drafts = JSON.parse(storage.getItem(DRAFTS_KEY) ?? 'null');
	} catch {
		return false;
	}
	if (drafts == null || typeof drafts !== 'object') return false;
	return Object.prototype.hasOwnProperty.call(drafts, `note:${userId}`);
}

/**
 * 受け取った共有（URLSearchParams の文字列）を投稿ダイアログに渡すか、/share ページへ移すか。
 * @returns {{ give: string | null } | { redirect: string }}
 */
export function shareHandoff(storage, userId, query) {
	if (query == null || query === '') return { give: query };
	if (draftWouldReplaceShare(storage, userId)) return { redirect: `/share?${query}` };
	return { give: query };
}
