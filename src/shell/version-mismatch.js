// 版の不一致（サーバーの版に合う frontend variant が手元に無い）を Sentry に送るかの判定（2026-12-07、MISSRIRICA-33）。
// 新しく入れた直後の同梱の版や、ライブアップデートを取り込む前の端末が、更新サーバーにはそのサーバーの版に合う
// variant があるのに「同梱されていないサーバーのバージョン」を報告していた。版の不一致の issue は
// 「足すべき variant の一覧」として使うので、OTA で取れる版は報告しない（取りに行く流れに任せる）。
// catalog（更新サーバーの最後の /check の結果。live-update.js の serverCatalog）が無いときは、これまでどおり報告する。
//
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/version-mismatch.test.mjs）。
// 版どうしの比べ方（sameServerVersion）は variant-select.js のものを呼び出し側から渡す
// （シェルのモジュール同士の import には build-shell のキャッシュ対策の ?v= が付かないため）

/**
 * variant の版（「元の版-ririca.N」）から元の版を取り出す。
 * 旧ビルドの「-ririca.N-<flavor>」も外す。sushi.ski（mendakon/sushiski）はビルド時に package.json の版の後ろへ
 * 「+sushi.<独自の版>」を付けるので、variant の版は「2026.11.0-ririca.0+sushi.1.1.2」になる。-ririca.N だけを外し、
 * 後ろの「+sushi.…」は残す（サーバーの「2026.11.0+sushi.1.1.2」と比べるため。2026-12-16）
 */
export function variantBaseVersion(variantVersion) {
	return String(variantVersion ?? '').replace(/-ririca\.\d+(?:-[^+]*)?/, '');
}

/**
 * catalog の variant のうち、サーバーの版に合うものの名前。無ければ null
 * @param {{ variants?: Record<string, string> } | null | undefined} catalog
 * @param {string} serverVersion
 * @param {(serverVersion: string, baseVersion: string) => boolean} sameVersion
 */
export function catalogVariantFor(catalog, serverVersion, sameVersion) {
	const variants = catalog?.variants;
	if (variants == null || typeof variants !== 'object') return null;
	for (const [name, version] of Object.entries(variants)) {
		if (typeof version === 'string' && sameVersion(serverVersion, variantBaseVersion(version))) return name;
	}
	return null;
}
