// シェルがネイティブ（CapacitorHttp）で送る通信の User-Agent（2026-12-04 オーナー了承）。
// サーバーの管理者がログを見て「MissRirica からの通信」と分かるよう、アプリの名前と版を名乗る。
// 形式: `MissRirica/<シェルの版> (<iOS|Android> <OS の版>; Capacitor)`。OS の版が取れなければ省く。
// ブラウザやほかのアプリは名乗らない（偽装しない）。
//
// WebView 全体（Misskey の画面の通信）には capacitor.config.json の appendUserAgent で
// 「MissRirica/<版>」を末尾に足している（ネイティブの設定なので、ストアのビルドで効く）。
//
// OS の版の取り方:
//   - iOS: WKWebView の UA は iOS 26 から OS の版が 18_6 などに固定されている（WebKit の方針）ため、
//     UA からは読まない。いまは取る手段が無いので省く
//   - Android: UA-CH（navigator.userAgentData の platformVersion）を優先する。UA の
//     「Android 10; K」は UA の縮小で固定された値なので使わない
//
// 画面に依存しない部分だけを置き、node --test で確かめる（test/shell/user-agent.test.mjs）

export const APP_NAME = 'MissRirica';

/** 版を User-Agent のトークンに使える文字だけにする（空なら null） */
export function sanitizeVersion(version) {
	if (typeof version !== 'string') return null;
	const cleaned = version.trim().replace(/[^A-Za-z0-9._+-]+/g, '-').replace(/^-+|-+$/g, '');
	return cleaned === '' ? null : cleaned;
}

/** OS の版の末尾の .0 を省き、数字とドットだけにする（14.0.0 → 14、18.1.0 → 18.1） */
export function normalizeOsVersion(version) {
	if (typeof version !== 'string') return null;
	const m = version.trim().match(/^\d+(?:[._]\d+)*/);
	if (m == null) return null;
	const parts = m[0].split(/[._]/);
	while (parts.length > 1 && parts[parts.length - 1] === '0') parts.pop();
	return parts.join('.');
}

/** Android の UA から OS の版を読む。縮小された UA の固定値（Android 10; K）は読まない */
export function androidVersionFromUserAgent(ua) {
	if (typeof ua !== 'string') return null;
	if (/Android 10; K[;)]/.test(ua)) return null;
	const m = ua.match(/Android (\d+(?:\.\d+)*)/);
	return m == null ? null : normalizeOsVersion(m[1]);
}

/** `MissRirica/<版> (<OS> <OS の版>; Capacitor)` を組み立てる。版が無ければ版を省き、OS も無ければ括弧ごと省く */
export function buildShellUserAgent({ version, platform, osVersion } = {}) {
	const v = sanitizeVersion(version);
	const product = v == null ? APP_NAME : `${APP_NAME}/${v}`;
	const os = platform === 'ios' ? 'iOS' : platform === 'android' ? 'Android' : null;
	if (os == null) return product;
	const osv = normalizeOsVersion(osVersion);
	return `${product} (${osv == null ? os : `${os} ${osv}`}; Capacitor)`;
}

/** 実行中の OS の版を調べる（取れなければ null） */
export async function detectOsVersion(win, platform) {
	if (platform !== 'android') return null; // iOS は上の理由で省く
	try {
		const data = win?.navigator?.userAgentData;
		if (typeof data?.getHighEntropyValues === 'function') {
			const { platformVersion } = await data.getHighEntropyValues(['platformVersion']);
			const v = normalizeOsVersion(platformVersion);
			if (v != null && v !== '0') return v;
		}
	} catch { /* UA-CH が使えなければ UA を読む */ }
	return androidVersionFromUserAgent(win?.navigator?.userAgent);
}

/**
 * ネイティブの通信に付ける User-Agent を作る。Web（開発プレビュー）では null（ブラウザの UA のまま）
 */
export async function createShellUserAgent(win, version) {
	const platform = win?.Capacitor?.getPlatform?.();
	if (platform !== 'ios' && platform !== 'android') return null;
	return buildShellUserAgent({ version, platform, osVersion: await detectOsVersion(win, platform) });
}
