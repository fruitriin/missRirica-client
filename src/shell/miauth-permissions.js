// MiAuth で求める権限（launcher.js の handleMiauth）。node --test で確かめる（test/shell/miauth-permissions.test.mjs）

// クライアントが使う標準の権限（misskey-js の permissions から admin:*、deprecated の messaging、
// 実体の無い user-groups を除いたもの）。本家 Web クライアント相当の操作ができる。
// kind の無い secure な API（2FA・パスワード変更・エクスポート・sw/register など）は MiAuth では使えない。
// 足した権限は、すでに MiAuth でログインしたアカウントにはログインし直すまで付かない（Sentry MISSRIRICA-31）
export const MIAUTH_PERMISSIONS = Object.freeze([
	'read:account', 'write:account',
	'read:blocks', 'write:blocks',
	'read:drive', 'write:drive',
	'read:favorites', 'write:favorites',
	'read:following', 'write:following',
	'read:mutes', 'write:mutes',
	'write:notes',
	'read:notifications', 'write:notifications',
	'read:reactions', 'write:reactions',
	'write:votes',
	'read:pages', 'write:pages',
	'read:page-likes', 'write:page-likes',
	'read:channels', 'write:channels',
	'read:gallery', 'write:gallery',
	'read:gallery-likes', 'write:gallery-likes',
	'read:flash', 'write:flash',
	'read:flash-likes', 'write:flash-likes',
	'read:clip-favorite', 'write:clip-favorite',
	'read:chat', 'write:chat',
	'read:invite-codes', 'write:invite-codes',
	'read:federation',
	'write:report-abuse',
]);

// tempura（lqvp/misskey-tempura。misskey.vip など）だけにある権限（2026-12-16、MISSRIRICA-45）。
// tempura は読み取りの API（charts/user/*・stats・users/clips・users/featured-notes・notes/featured・announcements・
// notes/llm-jobs/* など）もこれらの権限で保護していて、本家の権限だけでは PERMISSION_DENIED になる。
// 出典は ririca-main-tempura の packages/misskey-js/src/consts.ts の permissions（本家にあって tempura に無いものは無い。admin:* は除く）。
// ほかのサーバーには知らない権限名を送らないよう、tempura のときだけ足す
export const TEMPURA_EXTRA_PERMISSIONS = Object.freeze([
	'read:notes',
	'read:stats',
	'read:clip',
	'read:achievements',
	'read:announcements',
	'write:community-role',
]);

/** サーバーの版（/api/meta の version）か variant から、tempura かを見る（script/variant-rules.json の "-tempura" と同じ） */
export function isTempuraServer({ version, variant } = {}) {
	if (variant === 'tempura') return true;
	return typeof version === 'string' && /-tempura\b/i.test(version);
}

/**
 * MiAuth で求める権限の一覧。tempura のサーバーなら TEMPURA_EXTRA_PERMISSIONS を足す
 * @param {{ version?: string|null, variant?: string|null }} server
 * @returns {string[]}
 */
export function miauthPermissionsFor(server = {}) {
	return isTempuraServer(server) ? [...MIAUTH_PERMISSIONS, ...TEMPURA_EXTRA_PERMISSIONS] : [...MIAUTH_PERMISSIONS];
}
