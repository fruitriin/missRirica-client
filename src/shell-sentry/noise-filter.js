// Sentry に送らない報告の判定（beforeSend から使う）。
// CLAUDE.repo.md の「Sentry チェックをするときは、毎回フィルタの更新を検討する」に従って足す。
// 落とすのは MissRirica では直せないものに限り、何を落としたかと理由をここに書く

// AiScript（@syuilo/aiscript）のエラーの name。0.19 系・1.x 系とも同じ（built/esm/error.js）。
// '' は利用者のスクリプトが Core:abort などで自分で投げたもの（AiScriptUserError）
const AISCRIPT_ERROR_NAMES = new Set(['AiScript', 'Internal', 'Syntax', 'Type', 'Namespace', 'Runtime', 'Host', '']);

// 開発用の接続先（orb-dev-server の devN.localhost、OrbStack の *.orb.local など）
const DEV_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$|\.(localhost|orb\.local|test)$/;

/**
 * 開発・検証の環境からの報告か。2026-12-04 追加（オーナー指示「少なくともメール通知止めたい」）。
 * dev-server や Playwright での確認が既定オンのエラー報告で送られ、通知メールになっていた
 * （MISSRIRICA-10・M・P など）。environment が web（製品のアプリは ios / android）か、
 * 接続先（server_host タグ）が開発用のホストなら送らない。
 * ソースマップの確認などで送りたいときは localStorage の ririca:sentryDevReports を 'on' にする
 */
export function isDevEvent(event, { optIn = false } = {}) {
	if (optIn) return false;
	if (event?.environment === 'web') return true;
	const host = event?.tags?.server_host;
	return typeof host === 'string' && DEV_HOST.test(host.replace(/:\d+$/, ''));
}

/**
 * 利用者のスクリプト（プラグイン・Play・ウィジェット）の AiScript の実行時エラーか。
 * 2026-12-04 追加（MISSRIRICA-Z「Runtime: Cannot read prop of null」）。スクリプトの書き手の問題で、
 * MissRirica では直せないため送らない。
 * 圧縮でクラス名は消えるので、AiScriptError がクラスのフィールドとして必ず持つ自前の `info` と
 * `name` の組で見分ける（素の Error・TypeError などは `info` を持たず、name も 'TypeError' のように違う）
 */
export function isAiScriptError(err) {
	if (err == null || typeof err !== 'object') return false;
	if (!(err instanceof Error)) return false;
	return Object.hasOwn(err, 'info') && AISCRIPT_ERROR_NAMES.has(err.name);
}
