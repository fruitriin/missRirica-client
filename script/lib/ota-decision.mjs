// ota-publish.mjs が人の判断が要るとき（終了コード 3）に出す、止める理由の種類の印（Plan 0028 の本番投入後のレビューの反映）。
// 印は stderr の 1 行 `[decision:<種類>]`（variant があれば ` <a,b,...>` を続ける）で、理由の文はその後ろの行に書く。
// variant-watch（script/variant-watch/lib/pipeline.mjs）はこの印で理由を見分け、次の手を報告に載せる（文言の部分一致に頼らない）。
// 純関数だけを置く（test/variant-watch/publish-decision.test.mjs）

/** 止める理由の種類 */
export const DECISION_KINDS = Object.freeze({
	/** 基準の版を決められない（最新の production より新しい beta がある・--base の版が無い / 取り下げ済み） */
	'base-choice': '基準の版を人が選ぶ',
	/** 基準の版から引き継げない（鍵・セッションの鍵・組み方の版が違う、起動情報が無い、取り下げ済み、基準にできる版が無い） */
	'base-incompatible': '全量の配信が要る',
	/** --only の variant の手元の版が、基準の版より古い */
	downgrade: '手元の variant の版が戻る',
	/** --base の古い版を土台にすると、最新の production の variant が戻る・消える */
	'production-regression': 'production の variant が戻る',
	/** そのほかの差分の配信の組み立ての誤り（手元に無い・--only と --drop の重なり・配る variant が無いなど） */
	'partial-plan': '差分の配信を組めない',
	/** 手元から取る variant の一部の JS に Debug ID が入っていない（マップはある） */
	'local-debug-ids': '手元の variant の Debug ID の欠け',
	/** 手元から取る variant のソースマップの取り出しに失敗している（_sourcemaps_ が無い。ソースマップを作らない variant は除く） */
	'local-maps-missing': '手元の variant のマップの取り出しの失敗',
	/** 引き継ぐ variant が、基準の版に Debug ID なし（debugIds: false）で載っている */
	'inherited-debug-ids': '引き継ぐ variant の Debug ID の欠け',
	/** 全量の配信で、最新の production の版にある variant が手元に無い（配ると本番から消える） */
	'missing-variants': '手元に無い variant が本番から消える',
});

const NAME_RE = /^[A-Za-z0-9._-]+$/;
const LINE_RE = /^\[decision:([a-z][a-z-]*)\](?: ([A-Za-z0-9._,-]+))?$/;

/**
 * 印の 1 行を作る。variant の名前に使えない文字を含む名前は載せない（印の形を崩さないため）
 * @param {keyof typeof DECISION_KINDS} kind
 * @param {string[]} [names]
 */
export function decisionLine(kind, names = []) {
	if (!Object.hasOwn(DECISION_KINDS, kind)) throw new Error(`知らない判断の種類: ${kind}`);
	const safe = names.filter((n) => NAME_RE.test(n));
	return `[decision:${kind}]${safe.length > 0 ? ` ${safe.join(',')}` : ''}`;
}

/**
 * ota-publish の出力（stderr、または stdout と stderr を合わせたログ）から、印と理由を読む。
 * 理由は最後の印より後ろの空でない行（failDecision が印のあとに書く文）。印が無ければ種類 unknown、理由は末尾の 4 行
 * @param {string} text
 * @returns {{ decisions: { kind: string, names: string[] }[], reason: string }}
 */
export function parseDecisions(text) {
	const lines = String(text ?? '').split('\n').map((l) => l.trimEnd());
	const decisions = [];
	let last = -1;
	lines.forEach((line, i) => {
		const m = LINE_RE.exec(line.trim());
		if (m == null || !Object.hasOwn(DECISION_KINDS, m[1])) return;
		decisions.push({ kind: m[1], names: m[2] != null ? m[2].split(',').filter(Boolean) : [] });
		last = i;
	});
	if (decisions.length === 0) {
		return { decisions: [{ kind: 'unknown', names: [] }], reason: lines.map((l) => l.trim()).filter(Boolean).slice(-4).join(' ') };
	}
	return { decisions, reason: lines.slice(last + 1).map((l) => l.trim()).filter(Boolean).join(' ') };
}
