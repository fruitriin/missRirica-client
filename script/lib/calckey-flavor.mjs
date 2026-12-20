// Calckey 系（Cluckey）の variant を作るときの純関数（build-calckey-flavor.mjs。Plan 0018）。
// node --test で確かめる（test/script/calckey-flavor.test.mjs）

/**
 * 元にしたコミットの日付（git の %Y.%m.%d。ゼロ埋めあり）と SHA から版を作る。
 * Cluckey の vite.config.ts と同じく、月日のゼロ埋めを外し、SHA の先頭 6 文字を + でつなぐ。
 *   frontendVersion: 画面が名乗る版（サーバーの /api/meta の version と同じ形。例 2026.12.19+350c8c）
 *   variantVersion: variant の版（例 2026.12.19-ririca.0+350c8c）。シェルの variantBaseVersion が -ririca.N を外す
 */
export function calckeyVersions(gitDate, sha) {
	const m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(String(gitDate ?? '').trim());
	if (m == null) throw new Error(`コミットの日付の形が想定と違います: ${gitDate}`);
	if (typeof sha !== 'string' || !/^[0-9a-f]{6,40}$/i.test(sha)) throw new Error(`コミットの SHA の形が想定と違います: ${sha}`);
	const date = `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`;
	const hash = sha.slice(0, 6).toLowerCase();
	return { frontendVersion: `${date}+${hash}`, variantVersion: `${date}-ririca.0+${hash}` };
}

const BOOT_IMPORT_TARGET = 'const importTarget = `/assets/${CLIENT_ENTRY}`;';

/**
 * バックエンドの boot.js（サーバーが HTML に埋め込む起動の手前のスクリプト）を、シェルの読み込み方に合わせる。
 * 本体の取得先 /assets/${CLIENT_ENTRY} を /vite/${CLIENT_ENTRY} にする（/vite/ は build-shell が /vite/<flavor>/ に書き換える）。
 * VERSION・CLIENT_ENTRY・LANGS はシェルが window に置く（launcher.js の bootApp）。
 * 取得先の行が見つからない（boot.js の形が変わった）ときは例外にする
 */
export function rewriteCalckeyBoot(bootJs) {
	const text = String(bootJs ?? '');
	const count = text.split(BOOT_IMPORT_TARGET).length - 1;
	if (count !== 1) throw new Error(`boot.js の本体の取得先（${BOOT_IMPORT_TARGET}）が ${count} か所あります（1 か所のはず）`);
	return text.replace(BOOT_IMPORT_TARGET, 'const importTarget = `/vite/${CLIENT_ENTRY}`;');
}
