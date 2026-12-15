// MiAuth でログインしたアカウントの API が PERMISSION_DENIED を返したときの案内（2026-12-07、オーナー了承済み）。
// MiAuth のトークンは、ログインしたときに求めた権限しか持たない。MissRirica が求める権限を足しても
// （miauth-permissions.js の MIAUTH_PERMISSIONS。Sentry MISSRIRICA-31）、すでにログインしたアカウントにはログインし直すまで付かない。
// 画面には Misskey の「権限がありません」だけが出て理由が分からないので、システムメッセージで一度だけ案内する。
// 出すのはアカウントごと・ページの読み込みごとに 1 回（覚えておくのはこのモジュールの変数だけで、保存しない）。
//
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/permission-hint.test.mjs）

export const PERMISSION_HINT_MESSAGE = '権限が足りません。Riricaメニューからログインし直すと、新しい機能の権限が付きます';

function originOf(url) {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

export function createPermissionHint() {
	let target = null;
	const shown = new Set();
	return {
		/**
		 * 今開いているアカウント。MiAuth（tokenKind が 'miauth'）のときだけ案内の対象にする
		 * @param {{ instanceUrl: string, accountId?: string|null, tokenKind?: string|null }} account
		 */
		setAccount({ instanceUrl, accountId, tokenKind }) {
			const origin = originOf(instanceUrl);
			target = tokenKind === 'miauth' && origin != null && accountId != null ? { origin, key: `${origin}#${accountId}` } : null;
		},
		/**
		 * この API の失敗で案内を出すか。出すと決めたら記録し、同じアカウントでは以後 false
		 * @param {{ url: string, status: number, errorCode?: string|null }} failure
		 */
		shouldShow({ url, status, errorCode }) {
			if (target == null || status !== 403 || errorCode !== 'PERMISSION_DENIED') return false;
			if (originOf(url) !== target.origin) return false;
			if (shown.has(target.key)) return false;
			shown.add(target.key);
			return true;
		},
	};
}
