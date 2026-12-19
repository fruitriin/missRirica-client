// 判定の規則を足したときに、すでに別の variant で開いているサーバーの振り分けが変わらないかを確かめる（純関数）。Plan 0010「確認が必要なもの」の 2 つ目。
// variant の一覧（names）は前後で同じものを使い、規則の表の変更だけで選ばれる variant が変わるサーバーを拾う
// （本家のタグを足して「近い版」が変わるのは、規則の変更ではないので数えない）
import { recommendVariant } from '../../../src/shell/variant-select.js';
import { composeRules } from './classify.mjs';

/**
 * @param {{ before: object, after: object, names: string[], servers: Array<{ host: string, version: string, repositoryUrl?: string | null, basedMisskeyVersion?: string | null }>, intended?: Record<string, string> }} input
 *   before / after は script/variant-rules.json の中身。intended は「この host はこの variant に変わってよい」（足した fork の代表のサーバー）
 * @returns {Array<{ host: string, version: string, before: string | null, after: string | null }>} 意図しない振り分けの変化
 */
export function routingChanges({ before, after, names, servers, intended = {} }) {
	const oldRules = composeRules(before);
	const newRules = composeRules(after);
	const changes = [];
	const seen = new Set();
	for (const s of servers ?? []) {
		if (s == null || typeof s.version !== 'string' || seen.has(`${s.host}|${s.version}`)) continue;
		seen.add(`${s.host}|${s.version}`);
		const a = recommendVariant(s.version, oldRules, names, s.repositoryUrl ?? null, s.basedMisskeyVersion ?? null);
		const b = recommendVariant(s.version, newRules, names, s.repositoryUrl ?? null, s.basedMisskeyVersion ?? null);
		if (a === b) continue;
		if (intended[s.host] != null && intended[s.host] === b) continue;
		changes.push({ host: s.host, version: s.version, before: a, after: b });
	}
	return changes;
}
