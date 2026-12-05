// アカウントを切り替えたあとに開く画面を決める（2026-12-05、オーナーの提案）。
//
// 切り替えはリロード方式で、今の URL のまま開き直す（Misskey の設定画面から Riricaメニューへ来たときに、
// その画面へ戻れるようにするため）。ただ、アンテナ・リスト・チャットのルームなどは切り替え前のアカウントの
// ものなので、切り替えたあとは開けない（「アクセスできません」などになる）。別のサーバーのアカウントへ
// 切り替えたときは、ノートやユーザー・チャンネルの URL もそのサーバーには無い。
// そこで、切り替え先で開けない見込みの画面にいたら、タイムライン（/）へ戻す。
// 画面に依存しない判断はここに置き、node --test で確かめる（test/shell/account-switch.test.mjs）。

// どのアカウント・サーバーでも同じものが開ける画面（別のサーバーへ切り替えても残す）
const GENERIC_PATHS = [
	/^\/$/,
	/^\/settings(\/|$)/,
	/^\/my\/(notifications|favorites|drive|lists|antennas|clips|achievements|mentions|messages)\/?$/,
	/^\/(explore|search|chat|channels|about|about-misskey|announcements|custom-emojis-manager)\/?$/,
];

// 同じサーバーでも、切り替え前のアカウントのものなので開けない画面
const ACCOUNT_PRIVATE_PATHS = [
	/^\/timeline\/antenna\//,
	/^\/timeline\/list\//,
	/^\/my\/lists\/[^/]+/,
	/^\/my\/antennas\/[^/]+/,
	/^\/my\/drive\/(folder|file)\//,
	/^\/chat\/room\//,
	/^\/chat\/messages\//,
];

function originOf(url) {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

/**
 * 切り替えたあとに開くパス（クエリ・ハッシュを含む）を返す。今の画面のままでよければ currentPath をそのまま返す。
 * @param {{ currentPath: string, fromInstanceUrl?: string | null, toInstanceUrl?: string | null, sameAccount?: boolean }} args
 */
export function pathAfterAccountSwitch({ currentPath, fromInstanceUrl, toInstanceUrl, sameAccount = false }) {
	if (sameAccount || typeof currentPath !== 'string' || currentPath === '') return currentPath;
	const pathname = currentPath.split(/[?#]/)[0];
	const from = originOf(fromInstanceUrl);
	const to = originOf(toInstanceUrl);
	const sameServer = from != null && from === to;
	if (sameServer) {
		return ACCOUNT_PRIVATE_PATHS.some((re) => re.test(pathname)) ? '/' : currentPath;
	}
	return GENERIC_PATHS.some((re) => re.test(pathname)) ? currentPath : '/';
}
