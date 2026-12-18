// 自動で選んだ frontend variant を、起動のたびに接続先の版から選び直す（2026-12-06）。
// これまでは variant をログイン時に一度だけ選んで台帳に保存し、起動時は保存済みの名前をそのまま使っていた。
// そのため選び方（variant-select.js の判定）を直しても、既存のアカウントには効かなかった
// （例: 通しの月数で比べる修正 81a6e70c2c の前に 2024.11 のサーバーへ 2026.11.1 を選んだアカウント）。
//
// launcher.js の bootApp が起動後に取る /api/meta（サーバーの名前・アイコンの更新と同じ取得）に相乗りし、
// 選び直した結果は次の起動から使う（起動を遅らせない）。取得に失敗したら何もしない（保存済みを使い続ける）。
// 手で選んだ variant（Riricaメニューの「動作バージョン」、台帳の frontendVariantManual === true）は選び直さない。
// frontendVariantManual は手動選択の機能と同時に入ったので、フラグの無い既存のエントリーはすべて自動で選んだものとみなせる
//
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/variant-reselect.test.mjs）

/**
 * 接続先の版から選び直した variant を、そのサーバーの自動選択のアカウントに当てる。
 * そのサーバーのアカウントのどれかが手動選択なら、サーバー単位の手動選択とみなして何も変えない
 * （「動作バージョン」はサーバーの全アカウントに同じ値を保存する）
 * @param {object[]} entries 台帳の全エントリー（変更しない）
 * @param {string} instanceUrl 起動した接続先
 * @param {string|null} recommended /api/meta の版から選んだ variant（選べなければ null）
 * @returns {object[]} frontendVariant を書き換えたエントリーの写し（変わったものだけ。保存は呼び出し側）
 */
export function reselectAutoVariants(entries, instanceUrl, recommended) {
	if (typeof recommended !== 'string' || recommended === '') return [];
	const server = (entries ?? []).filter((e) => e?.instanceUrl === instanceUrl);
	if (server.some((e) => e.frontendVariantManual === true)) return [];
	return server
		.filter((e) => e.frontendVariant !== recommended)
		.map((e) => ({ ...e, frontendVariant: recommended }));
}

/**
 * 判定の結果（variant-select.js の recommendVariantDetail）のうち、台帳に保存してよい variant（2026-12-18）。
 * 規則が指したフォーク（wanted）が選べる一覧に無く、選べる一覧が同梱だけ（OTA の catalog をまだ得ていない）ときは保存しない（null）。
 * そのまま保存すると、シュリンピアのサーバーなどで台帳のフォークが本家の版に書き換わり、catalog を得たあとも
 * フォークを取りに行かなくなる。catalog を得ていて、その中にも無いフォークなら、選んだ本家の版を保存する
 * @param {{ variant: string | null, wanted: string | null } | null | undefined} detail
 * @param {boolean} catalogKnown OTA の catalog（最後の /check の結果）を持っているか
 * @returns {string | null}
 */
export function variantToSave(detail, catalogKnown) {
	if (detail == null || typeof detail.variant !== 'string' || detail.variant === '') return null;
	if (detail.wanted != null && catalogKnown !== true) return null;
	return detail.variant;
}
