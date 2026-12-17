// variant ごとの、利用者に見せるサーバーの名前（script/variant-rules.json の labels）を、
// ririca-assets.json の variantRules に足す行（{ variant, label }）にする。
// 行は match も repository も持たないので、判定（src/shell/variant-select.js の recommendVariant）では読み飛ばされ、
// シェルは variantLabelsFromRules でこの行だけを読む。規則と一緒に署名されて catalog.signedRules に載る

const LABEL_MAX = 100;

/**
 * labels（{ "<variant>": "<サーバーの名前>" }）を規則の行の配列にする。名前の順に並べる（署名する body を安定させる）。
 * 壊れた値（文字列でない・空・長すぎる）があれば止める（表の書き間違いをビルドで見つける）
 * @param {unknown} labels
 * @returns {{ variant: string, label: string }[]}
 */
export function variantLabelRows(labels) {
	if (labels == null) return [];
	if (typeof labels !== 'object' || Array.isArray(labels)) throw new Error('variant-rules.json の labels は { "<variant>": "<サーバーの名前>" } の形にしてください');
	return Object.keys(labels).sort().map((variant) => {
		const label = labels[variant];
		if (typeof label !== 'string' || label.trim() === '' || label.length > LABEL_MAX || label !== label.trim()) {
			throw new Error(`variant-rules.json の labels.${variant} が読めません（前後に空白の無い ${LABEL_MAX} 文字以内の文字列にしてください）: ${JSON.stringify(label)}`);
		}
		return { variant, label };
	});
}
