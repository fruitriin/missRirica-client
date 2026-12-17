// フォーク・バージョン（variant）の更新ログを Riricaメニューの「システムメッセージ」タブで見せるための処理（Plan 0024 項目 5）。
// 配信のスクリプト（script/ota-publish.mjs）が直前の版との差分から script/variant-changelog.json に自動で書き、
// build-shell.mjs が www/changelog-variants.json（新しい順の項目の配列）にする。DOM に触れない純粋な関数だけを置く。
// 項目: { date, versions: [版名...], changes: [{ variant, change: 'added'|'updated'|'rebuilt'|'removed', from?, to?, version? }] }
// 文言は docs/design.md に従い、variant を「フォーク」「バージョン」と呼ぶ（「画面」とは呼ばない）。
// フォークのサーバーの名前の表（labels: variant → サーバーの名前）は呼び出し側が渡す（variant-select.js の variantLabelsFromRules。元は script/variant-rules.json の labels）

import { forkServerLabel } from './ota-progress-view.js';
import { compareOtaVersions, parseOtaVersion } from './ota-version.js';

/**
 * 「misskey.io 用のフォーク」「本家 Misskey のバージョン 2026.12.0」
 * @param {string} variantName
 * @param {Record<string, string> | null | undefined} [labels] variant → サーバーの名前（無い variant は variant の名前で言う）
 */
export function variantLabel(variantName, labels) {
	if (typeof variantName === 'string' && /^\d/.test(variantName)) return `本家 Misskey のバージョン ${variantName}`;
	return `${forkServerLabel(variantName, labels)} 用のフォーク`;
}

// frontend の版の末尾の `-ririca.<n>`（MissRirica の手直しの番号）は利用者に意味が無いので外す
const plainVersion = (version) => String(version ?? '').replace(/-ririca\.\d+$/, '');
// 英数字で終わる名前（「本家 Misskey のバージョン 2026.11.1」など）のあとの助詞の前に空白を入れる
const withParticle = (text, particle) => `${text}${/[0-9A-Za-z]$/.test(text) ? ' ' : ''}${particle}`;

/**
 * 1 件の変更の文（チェンジログの箇条と同じく「〜した」で書く）
 * @param {object} change
 * @param {Record<string, string> | null | undefined} [labels] variant → サーバーの名前
 */
export function describeVariantChange(change, labels) {
	const label = variantLabel(change?.variant, labels);
	switch (change?.change) {
		case 'added':
			return `${withParticle(label, 'を')}追加した（${plainVersion(change.to)}）`;
		case 'updated':
			return `${withParticle(label, 'を')}新しいバージョンに合わせて作り直した（${plainVersion(change.from)} → ${plainVersion(change.to)}）`;
		case 'rebuilt':
			return `${withParticle(label, 'を')}作り直した`;
		case 'removed':
			return `${withParticle(label, 'を')}外した`;
		default:
			return label;
	}
}

/** 整えた項目の一覧（読めないものは捨てる）。id は画面の要素の id に使う */
export function normalizeVariantEntries(raw) {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((e) => e != null && typeof e.date === 'string' && Array.isArray(e.versions) && Array.isArray(e.changes))
		.map((e, i) => ({ id: `variant-changelog-${i}`, date: e.date, versions: e.versions.filter((v) => typeof v === 'string'), changes: e.changes }));
}

/** その版で配った項目（無ければ null） */
export function findVariantChangelogEntry(entries, version) {
	if (!Array.isArray(entries) || typeof version !== 'string') return null;
	return entries.find((e) => e.versions.includes(version)) ?? null;
}

/**
 * 前に起動した版から今の版までの、フォーク・バージョンだけの更新の項目（新しい順）と、変わった variant の名前。
 * 新しい形の版名で、ストアの版と n が同じとき（m だけが変わったとき）だけ数える。前の版がストアの版（同梱）なら n = 0 として扱う
 * @returns {{ entries: object[], variants: string[] }}
 */
export function variantChangesBetween(entries, previous, current) {
	const empty = { entries: [], variants: [] };
	const cur = parseOtaVersion(current);
	const prev = parseOtaVersion(previous);
	if (cur?.form !== 'rev' || prev == null || prev.native !== cur.native) return empty;
	const prevN = prev.form === 'store' ? 0 : prev.form === 'rev' ? prev.n : null;
	const prevM = prev.form === 'store' ? 0 : prev.form === 'rev' ? prev.m : null;
	if (prevN !== cur.n || prevM == null || prevM >= cur.m) return empty;
	const inRange = (v) => {
		const p = parseOtaVersion(v);
		return p?.form === 'rev' && p.native === cur.native && p.n === cur.n && p.m > prevM && p.m <= cur.m;
	};
	const hit = (Array.isArray(entries) ? entries : []).filter((e) => e.versions.some(inRange));
	const variants = [...new Set(hit.flatMap((e) => e.changes.map((c) => c?.variant)).filter((v) => typeof v === 'string'))].sort();
	// 項目ごとに、範囲に入った版名のうち最新のもの（控えの「›」とバッジに使う。L6）
	const versions = hit.map((e) => e.versions.filter(inRange).sort(compareOtaVersions).at(-1));
	return { entries: hit, variants, versions };
}

/**
 * フォーク・バージョンの控えに持たせる版名: 当たった項目のうち、この端末が使う variant を含むものの最新の版名
 * （今の版の項目が無くても〔m が飛んだ・使う variant が変わらなかった版〕、「›」とバッジが更新ログの項目に当たるように。Plan 0024 レビュー L6）
 * @param {{ entries: object[], versions: string[] }} between variantChangesBetween の結果
 * @param {string[]} usedVariants この端末が使う variant
 */
export function latestVariantChangeVersion(between, usedVariants) {
	const used = new Set(usedVariants ?? []);
	const candidates = (between?.entries ?? [])
		.map((entry, i) => ({ entry, version: between.versions?.[i] }))
		.filter(({ entry, version }) => typeof version === 'string' && entry.changes.some((c) => used.has(c?.variant)))
		.map(({ version }) => version)
		.sort(compareOtaVersions);
	return candidates.at(-1) ?? null;
}

/**
 * フォーク・バージョンだけが更新されたときに「システムメッセージ」の控えに残す文（トーストは出さない。2026-12-18 オーナー回答）。
 * この端末が使うフォーク・バージョンが含まれるときだけ返す（使っていないものだけが変わったなら null）
 * @param {string[]} changedVariants variantChangesBetween の variants
 * @param {string[]} usedVariants この端末が使う variant（live-update.js の neededVariants）
 * @param {Record<string, string> | null | undefined} [labels] variant → サーバーの名前
 */
export function variantUpdateMessage(changedVariants, usedVariants, labels) {
	const used = new Set(usedVariants ?? []);
	const hit = (changedVariants ?? []).filter((v) => used.has(v));
	if (hit.length === 0) return null;
	const names = hit.slice(0, 2).map((v) => variantLabel(v, labels));
	const rest = hit.length > 2 ? ` ほか ${hit.length - 2} 件` : '';
	return `${withParticle(`${names.join('・')}${rest}`, 'を')}更新しました`;
}
