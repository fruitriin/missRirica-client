// ストアの更新のお知らせ（2026-12-05、オーナーの依頼）。
//
// 更新サーバーの /check は、ストアで公開中の最新版が設定されていれば store: { version, url } を返す
// （updater/src/release.ts の storeFor。運用は CLAUDE.repo.md のライブアップデートの節）。
// 端末のネイティブの版（App.getInfo().version）がそれより古ければ、「ストアの更新もあります」と知らせる。
// ライブアップデートでは届かないネイティブの修正（OTA を取り込めない不具合など）へ、ストアから更新してもらうため。
// この判断は画面に依存しないのでここに置き、node --test で確かめる（test/shell/store-update.test.mjs）。

/** ストアのページ（iOS は App Store の app ID、Android は Play のパッケージ）。シェルが持つ既定 */
export const STORE_URLS = {
	ios: 'https://apps.apple.com/app/id1659214999',
	android: 'https://play.google.com/store/apps/details?id=space.riinswork.missririca',
};

// /check の応答は署名されていないので、開いてよいストアのページは自分のアプリのページに限る
// （サーバーが別の URL を返しても、それは開かずに既定を使う）
const ALLOWED_URLS = {
	ios: /^https:\/\/apps\.apple\.com\/([a-z]{2}\/)?app\/([^/?#]+\/)?id1659214999([?#].*)?$/,
	android: /^https:\/\/play\.google\.com\/store\/apps\/details\?id=space\.riinswork\.missririca(&[^#]*)?$/,
};

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

/**
 * 版（major.minor.patch。`-…`・`+…` は無視する）を比べる。a が古ければ負、同じなら 0、新しければ正。
 * どちらかが読めなければ null
 */
export function compareVersions(a, b) {
	const x = VERSION_RE.exec(String(a ?? ''));
	const y = VERSION_RE.exec(String(b ?? ''));
	if (x == null || y == null) return null;
	for (let i = 1; i <= 3; i++) {
		const d = Number(x[i]) - Number(y[i]);
		if (d !== 0) return d < 0 ? -1 : 1;
	}
	return 0;
}

/**
 * /check の応答の store を検証して { version, url } にする。形が違えば null。
 * url は自分のアプリのストアのページに限り、それ以外ならプラットフォームの既定にする
 */
export function parseStoreInfo(raw, platform) {
	if (STORE_URLS[platform] == null) return null;
	if (raw == null || typeof raw !== 'object') return null;
	const version = raw.version;
	if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return null;
	const url = typeof raw.url === 'string' && ALLOWED_URLS[platform].test(raw.url) ? raw.url : STORE_URLS[platform];
	return { version, url };
}

/** 端末の版より新しい版がストアにあれば store を返す。無ければ（同じ・古い・読めない）null */
export function storeUpdateFor(nativeVersion, store) {
	if (store == null) return null;
	const cmp = compareVersions(nativeVersion, store.version);
	return cmp != null && cmp < 0 ? store : null;
}

/**
 * お知らせ（トースト）を出すか。
 * - 閉じた版（dismissedVersion）と同じ版では出さない（新しい版がストアに出たらまた出す）
 * - 同じ起動のあいだ（shownVersion）は一度だけ
 */
export function shouldShowStoreNotice(update, { dismissedVersion = null, shownVersion = null } = {}) {
	if (update == null) return false;
	return update.version !== dismissedVersion && update.version !== shownVersion;
}
