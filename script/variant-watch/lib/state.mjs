// variant-watch の段の記録（~/.cache/missririca-variant-watch/state.json）と、落ちたあとの再開・巻き戻しの決め方。Plan 0010 項目 1。
//
// 段（この順に進む）:
//   collect   版の不一致を拾って分類し、作るものを決める（読むだけ）
//   build     統合（cherry-pick）・手直しの積み直し・ビルド（作る variant ごと。統合の衝突は Claude が解いて `continue`）
//   verify    確かめ（npm test・lint・build:shell・判定の規則の影響・visitor で開く）
//   push      fork へ ririca-main-<flavor>・base-<flavor> を push
//   commit    script/ の変更を 2.0 の上に当て直してコミットし、origin の 2.0 に push
//   publish   OTA を各プラットフォームの最新のストアの版向けに production へ
//   check     /check で新しい版が返ることを確かめ、更新ログをコミット
//   report    報告（Slack・reports/）と後始末
//
// 落ちたあと（state.json が残っていて done でない）の扱い（Plan 0010 項目 1 の表）:
//   push より前（collect・build・verify）で落ちた → 作業場所を戻して最初からやり直す（rollback）
//   push の後                                     → 続きから（commit → publish → check → report）
//   commit の後、publish の前                     → 続きから publish
//   publish の後                                   → check と報告・後始末だけ
//   push の段の途中（fork へ push 済みの variant がある）→ push の段から続ける（コードレビュー M1。push 済みのものは飛ばす）
//   配信待ち（phase: held）                       → resumeFrom の段から続ける（OTA の版名がシェルの更新になった・/check が NG。コードレビュー M3・M4）
//   確認の段の判断待ち（phase: awaiting-review） → Claude が review・continue で続ける（12 時間を超えたら次の run が戻す）
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const STAGES = ['collect', 'build', 'verify', 'push', 'commit', 'publish', 'check', 'report'];

/** stage が終わった段として記録されているか */
export function completed(state, stage) {
	return Array.isArray(state?.completed) && state.completed.includes(stage);
}

/**
 * 残っている state から、次の実行がすることを決める（純関数）。
 * @param {object | null} state
 * @returns {{ action: 'fresh' } | { action: 'rollback', reason: string } | { action: 'resume', from: string, reason: string } | { action: 'await-conflict', flavor: string } | { action: 'await-review', flavors: string[] }}
 */
export function decideRecovery(state) {
	if (state == null || state.phase === 'done' || state.phase === 'aborted') return { action: 'fresh' };
	if (state.dryRun === true) return { action: 'rollback', reason: '試しの実行（--dry-run）の作業場所を戻す' };
	// 配った版も fork へ push したものも無いのに配信待ちになっている（2026-12-19 の初回の実行: 作ったものが全部落ち、除外の一覧だけを
	// コミットしたのに /check を NG にした）。続ける段が無いので、最初からやり直す（持ち越しは history.json に書き済み）
	const nothingOut = (state.published ?? []).length === 0 && !(state.targets ?? []).some((t) => t.status === 'pushed');
	if (state.phase === 'held' && nothingOut) {
		return { action: 'rollback', reason: '配信待ちだが、配った版も fork へ push したものも無い（除外の一覧などだけのコミット）。最初からやり直す' };
	}
	if (state.phase === 'held' && STAGES.includes(state.resumeFrom)) {
		return { action: 'resume', from: state.resumeFrom, reason: `配信待ち（${state.heldReason ?? '理由不明'}）。${state.resumeFrom} からやり直す`, held: true };
	}
	if (completed(state, 'report')) return { action: 'resume', from: 'finish', reason: '報告まで済んでいる。後始末だけ行う' };
	if (completed(state, 'check')) return { action: 'resume', from: 'report', reason: '/check まで済んでいる。報告と後始末を行う' };
	if (completed(state, 'publish')) return { action: 'resume', from: 'check', reason: 'OTA を配った後で落ちた。/check で確かめ、報告と後始末を行う' };
	if (completed(state, 'commit')) return { action: 'resume', from: 'publish', reason: '2.0 へのコミットの後、OTA の前で落ちた。続きから OTA を出す' };
	if (completed(state, 'push')) return { action: 'resume', from: 'commit', reason: 'fork への push の後で落ちた。続きから（コミット → OTA）' };
	if ((state.targets ?? []).some((t) => t.status === 'pushed')) return { action: 'resume', from: 'push', reason: 'fork への push の途中で落ちた。push の段から続ける（push 済みのものは飛ばす）' };
	const waiting = (state.targets ?? []).find((t) => t.status === 'conflict');
	if (waiting != null && state.phase === 'awaiting-conflict') return { action: 'await-conflict', flavor: waiting.flavor };
	// 確認の段（review）の判断待ち。判断が済んで needs-review が無くなっていても、continue を待つ（build から続ける）
	if (state.phase === 'awaiting-review') return { action: 'await-review', flavors: (state.targets ?? []).filter((t) => t.status === 'needs-review').map((t) => t.flavor) };
	return { action: 'rollback', reason: `push より前（${state.stage ?? '不明'}）で止まった。作業場所を戻して最初からやり直す` };
}

/** 次に実行する段（from から後ろ） */
export function stagesFrom(from) {
	if (from === 'finish') return [];
	const i = STAGES.indexOf(from);
	return i < 0 ? [] : STAGES.slice(i);
}

export function loadState(path) {
	if (!existsSync(path)) return null;
	try {
		return JSON.parse(readFileSync(path, 'utf-8'));
	} catch {
		return { phase: 'broken', stage: 'unknown' };
	}
}

export function saveState(path, state) {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, '\t')}\n`);
	renameSync(tmp, path);
}

/** 段を終えたことを記録する（同じ段を二度足さない） */
export function markCompleted(state, stage) {
	const list = Array.isArray(state.completed) ? state.completed : [];
	return { ...state, completed: list.includes(stage) ? list : [...list, stage] };
}

/** 作る variant のうち、配れるところまで進んだもの（push 以降の段で扱う） */
export function readyTargets(state) {
	return (state.targets ?? []).filter((t) => t.status === 'verified' || t.status === 'pushed');
}

/**
 * 段を順に実行する。段を終えるたびに state を保存するので、途中で落ちても decideRecovery で続きが決まる。
 * 段の関数は state を受け取り、新しい state を返す（{ ...state, halt: '理由' } を返すとそこで止まる。統合の衝突待ちなど）。
 * @param {object} state
 * @param {Record<string, (state: object) => Promise<object>>} impl 段の名前 → 関数
 * @param {{ from?: string, save: (state: object) => void, failAfter?: string | null }} opts failAfter は試験用（その段を終えた直後に落とす）
 */
export async function runStages(state, impl, { from = 'collect', save, failAfter = null }) {
	let current = state;
	for (const stage of stagesFrom(from)) {
		if (completed(current, stage)) continue;
		current = { ...current, stage };
		save(current);
		const next = await impl[stage](current);
		if (next?.halt != null) {
			save(next);
			return next;
		}
		current = markCompleted(next, stage);
		save(current);
		if (failAfter === stage) throw new Error(`試験のため ${stage} の直後で止めた（MISSRIRICA_VW_FAIL_AFTER）`);
	}
	return current;
}
