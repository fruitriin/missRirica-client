// OTA の配り方（全量か差分か。Plan 0028 項目 5）。script/variant-watch/settings.json の publishMode で決める。
// 純関数（引数の組み立て）と設定の読み込みだけを置き、node --test で確かめる（test/variant-watch/publish-mode.test.mjs）
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PUBLISH_MODES = ['full', 'partial'];
/** ota-publish.mjs が人の判断が要るときに返す終了コード（全量で配り直す・--base を選ぶ・欠けた variant を外すなど）。配信待ちにする */
export const EXIT_NEEDS_DECISION = 3;
const DEFAULTS = { publishMode: 'full', minFreeGbFull: 30, minFreeGbPartial: 15 };

/** 設定の中身を正す（純関数）。知らない値は既定（full）に倒す */
export function normalizeSettings(raw) {
	const r = raw != null && typeof raw === 'object' ? raw : {};
	const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
	return {
		publishMode: PUBLISH_MODES.includes(r.publishMode) ? r.publishMode : DEFAULTS.publishMode,
		minFreeGbFull: num(r.minFreeGbFull, DEFAULTS.minFreeGbFull),
		minFreeGbPartial: num(r.minFreeGbPartial, DEFAULTS.minFreeGbPartial),
	};
}

/** <root>/script/variant-watch/settings.json を読む（無ければ既定） */
export function readSettings(root) {
	const path = join(root, 'script', 'variant-watch', 'settings.json');
	if (!existsSync(path)) return normalizeSettings(null);
	return normalizeSettings(JSON.parse(readFileSync(path, 'utf-8')));
}

/** ディスクの空きの下限（GB） */
export function minFreeGb(settings) {
	return settings.publishMode === 'partial' ? settings.minFreeGbPartial : settings.minFreeGbFull;
}

/**
 * ota-publish.mjs に渡す引数（純関数）。
 * - full: 今までどおり（--dry-run は --promote なし、配信は --promote --sentry）
 * - partial: --reuse-previous --only <作った variant>。基準の版は --promote の規則（最新の production）で選ぶので、
 *   版名を決める --dry-run にも --promote を付けて同じ基準を使う。--dry-run には --require-debug-ids も付ける
 * @param {{ mode: 'full' | 'partial', native: string, flavors: string[], dryRun: boolean }} input
 */
export function publishArgs({ mode, native, flavors, dryRun }) {
	const args = ['script/ota-publish.mjs', 'publish', '--remote', '--native', native];
	if (mode === 'partial') {
		if (flavors.length === 0) throw new Error('差分の配信に渡す variant がありません');
		args.push('--reuse-previous', '--only', [...flavors].sort().join(','), '--promote');
		// 版名を決める --dry-run でも、引き継ぐ variant の Debug ID を確かめる（本番の配信は --sentry で確かめるので、fork へ push したあとに止まらないよう先に見る）
		if (dryRun) args.push('--dry-run', '--require-debug-ids');
		else args.push('--sentry');
		return args;
	}
	if (dryRun) args.push('--dry-run');
	else args.push('--promote', '--sentry');
	return args;
}
