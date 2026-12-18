// 日本語の文の組み立てで使う小さな関数（DOM に触れない）。
// 英数字で終わる名前（「本家 Misskey のバージョン 2026.12.0」など）のあとに助詞を続けるときは、間に空白を入れる
// （「2026.12.0に」ではなく「2026.12.0 に」。docs/design.md の表記にそろえる）。
// フォーク・バージョンの更新ログ（variant-changelog.js）と、裏でのダウンロードの知らせ（ota-progress-view.js）で使う

/**
 * 名前のあとに助詞を続ける。名前が英数字で終わるときだけ間に空白を入れる
 * @param {string} text
 * @param {string} particle 「を」「に」「の」など
 */
export function withParticle(text, particle) {
	const s = String(text ?? '');
	return `${s}${/[0-9A-Za-z]$/.test(s) ? ' ' : ''}${particle}`;
}
