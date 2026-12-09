// 同じエラーの報告を、ページの読み込みごとに数件までにする（2026-12-07、MISSRIRICA-24、オーナー了承済み）。
// 画面の不具合は、同じ操作や再描画のたびに同じ例外を投げ続けることがある。MISSRIRICA-24 は Android の 1 台から
// 5 分で 115 件届いた。1 件目から数件あれば原因は読めるので、残りは送らない（Sentry の受け入れ枠も守る）。
//
// 鍵は「例外の型＋文言＋例外の起きた側の in-app のフレーム（ファイル・行・列）」。同じ鍵は 1 ページの読み込みあたり
// REPEAT_LIMIT 件まで送る。ページを読み直すと数え直す（モジュールの変数に持つだけで、保存しない）。
// 起動エラー・版の不一致・テスト送信・フィードバックは、1 件ずつ意味があるので数えない。
//
// Sentry の SDK に依存しない部分だけを置き、node --test で確かめる（test/shell/sentry-repeat-limit.test.mjs）

import { topInAppFrame } from './event-kind.js';
import { mainException } from './network-failure.js';

/** 同じ鍵の報告を 1 ページの読み込みで送る上限 */
export const REPEAT_LIMIT = 3;

/** 数えない報告の種類（タグ kind） */
const EXEMPT_KINDS = new Set(['boot-error', 'version-mismatch', 'test', 'feedback']);

/** 数えない報告か（起動エラー・版の不一致・テスト送信・フィードバック） */
export function isRepeatExempt(event) {
	if (event == null) return true;
	if (event.type === 'feedback') return true;
	return EXEMPT_KINDS.has(event.tags?.kind);
}

/**
 * 報告の鍵。例外のイベントは型・文言・例外の起きた側の in-app のフレーム、メッセージのイベントは文言。
 * どちらも無ければ null（数えない）
 */
export function repeatKey(event) {
	const ex = mainException(event);
	if (ex != null) {
		const frame = topInAppFrame(event);
		const where = frame == null ? '' : `${frame.filename ?? ''}:${frame.lineno ?? ''}:${frame.colno ?? ''}`;
		return `ex|${ex.type ?? ''}|${ex.value ?? ''}|${where}`;
	}
	const message = typeof event?.message === 'string' ? event.message : event?.logentry?.message;
	return typeof message === 'string' ? `msg|${message}` : null;
}

const MAX_REPEAT_KEYS = 256;

/** ページの読み込みごとの数え。allow(event) が false なら送らない */
export function createRepeatLimiter(limit = REPEAT_LIMIT, maxKeys = MAX_REPEAT_KEYS) {
	const counts = new Map();
	return {
		allow(event) {
			if (isRepeatExempt(event)) return true;
			const key = repeatKey(event);
			if (key == null) return true;
			if (!counts.has(key) && counts.size >= maxKeys) {
				const oldest = counts.keys().next().value;
				if (oldest !== undefined) counts.delete(oldest);
			}
			const n = (counts.get(key) ?? 0) + 1;
			counts.set(key, n);
			return n <= limit;
		},
	};
}
