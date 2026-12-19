// variant-watch の鍵（~/.cache/missririca-variant-watch/lock）。Plan 0010 項目 1。
// 自動の実行も、対話のセッションが misskey/ の統合・ビルド・ota-publish.mjs を使うときも、この鍵を取る。
//
// 鍵の中身（JSON）: { kind: 'auto' | 'manual', owner, pid, runId, stage, startedAt, updatedAt, host }
// - auto: run.mjs の実行。pid が生きていれば使用中。pid が止まっていれば「落ちた実行」で、次の実行が段の記録から再開・巻き戻しをする
// - manual: 対話のセッション（`run.mjs lock acquire --owner …`）。pid を持たないので、解放されるまで使用中とみなす
// - 12 時間を超えた鍵は「放置された作業」として報告する（勝手に壊さない。落ちた auto の実行の引き継ぎは除く）
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { hostname } from 'node:os';

export const STALE_HOURS = 12;

/** pid のプロセスが生きているか（自分の権限で signal 0 を送れるか） */
export function pidAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		// EPERM は「ある（が自分のものではない）」
		return err?.code === 'EPERM';
	}
}

export function readLock(path) {
	if (!existsSync(path)) return null;
	try {
		const lock = JSON.parse(readFileSync(path, 'utf-8'));
		return lock != null && typeof lock === 'object' ? lock : { broken: true };
	} catch {
		return { broken: true };
	}
}

/**
 * 今ある鍵の扱いを決める（純関数）。
 * @returns {{ state: 'free' } | { state: 'busy', reason: string, abandoned: boolean } | { state: 'stale-auto', reason: string, abandoned: boolean }}
 *   stale-auto: auto の実行が落ちたあと（pid が止まっている）。引き継いで段の記録から再開・巻き戻しをしてよい
 */
export function judgeLock(lock, { now = Date.now(), alive = pidAlive } = {}) {
	if (lock == null) return { state: 'free' };
	const started = Date.parse(lock.updatedAt ?? lock.startedAt ?? '');
	const ageHours = Number.isFinite(started) ? (now - started) / 3_600_000 : Infinity;
	const abandoned = ageHours >= STALE_HOURS;
	if (lock.broken) return { state: 'busy', reason: '鍵のファイルが読めない（中身を確かめてから消す）', abandoned: true };
	if (lock.kind === 'auto') {
		if (lock.host != null && lock.host !== hostname()) return { state: 'busy', reason: `別のマシン（${lock.host}）の実行が持っている`, abandoned };
		if (alive(lock.pid)) return { state: 'busy', reason: `variant-watch の実行（pid ${lock.pid}、段 ${lock.stage ?? '?'}）が動いている`, abandoned };
		return { state: 'stale-auto', reason: `variant-watch の実行（${lock.runId ?? '?'}、段 ${lock.stage ?? '?'}）が途中で止まっている。次の run・continue が引き継ぐ（status で確かめる）`, abandoned };
	}
	return { state: 'busy', reason: `対話のセッション（${lock.owner ?? '不明'}）が持っている`, abandoned };
}

function writeAtomic(path, text) {
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, text);
	renameSync(tmp, path);
}

/**
 * 鍵を取る。取れなければ { ok: false, … }。auto の落ちた実行の鍵は takeOver: true のときだけ引き継ぐ
 * @param {string} path
 * @param {{ kind: 'auto' | 'manual', owner: string, runId?: string, stage?: string, takeOver?: boolean, now?: number, alive?: (pid: number) => boolean, pid?: number | null }} opts
 */
export function acquireLock(path, opts) {
	mkdirSync(dirname(path), { recursive: true });
	const nowIso = new Date(opts.now ?? Date.now()).toISOString();
	const body = {
		kind: opts.kind,
		owner: opts.owner,
		pid: opts.kind === 'auto' ? (opts.pid ?? process.pid) : null,
		runId: opts.runId ?? null,
		stage: opts.stage ?? null,
		startedAt: nowIso,
		updatedAt: nowIso,
		host: hostname(),
	};
	const tmp = `${path}.${process.pid}.new`;
	writeFileSync(tmp, JSON.stringify(body, null, '\t'));
	try {
		linkSync(tmp, path);
		return { ok: true, lock: body, tookOver: false };
	} catch (err) {
		if (err?.code !== 'EEXIST') throw err;
		const existing = readLock(path);
		const judged = judgeLock(existing, { now: opts.now, alive: opts.alive });
		if (judged.state === 'free') {
			// 読む前に消えた。もう一度だけ試す
			try {
				linkSync(tmp, path);
				return { ok: true, lock: body, tookOver: false };
			} catch {
				return { ok: false, existing: readLock(path), judged: judgeLock(readLock(path), { now: opts.now, alive: opts.alive }) };
			}
		}
		if (judged.state === 'stale-auto' && opts.takeOver === true && opts.kind === 'auto') {
			return takeOver(path, existing, body, opts, nowIso);
		}
		return { ok: false, existing, judged };
	} finally {
		try { unlinkSync(tmp); } catch { /* 消えていてよい */ }
	}
}

/**
 * 落ちた実行の鍵を引き継ぐ（コードレビュー L1）。同時に 2 つが引き継ごうとしても 1 つだけが取れるよう、
 * (1) 鍵を自分だけの名前へ rename で退かす（rename は 1 つしか成功しない）→ (2) 退かしたものが読んだ鍵と同じかを確かめる →
 * (3) 新しい鍵を排他作成（link）で置く。runId と startedAt は元の実行のものを残す
 */
function takeOver(path, existing, body, opts, nowIso) {
	const aside = `${path}.${process.pid}.taking`;
	try {
		renameSync(path, aside);
	} catch {
		// ほかが先に退かした・消した
		const now = readLock(path);
		return { ok: false, existing: now, judged: judgeLock(now, { now: opts.now, alive: opts.alive }) };
	}
	const moved = readLock(aside);
	const same = moved != null && !moved.broken && moved.pid === existing.pid && moved.runId === existing.runId && moved.startedAt === existing.startedAt;
	if (!same || judgeLock(moved, { now: opts.now, alive: opts.alive }).state !== 'stale-auto') {
		// 読んだあとに別の持ち主の鍵に替わっていた。元へ戻す（戻せなければ退かしたものを残して報告する）
		try { linkSync(aside, path); unlinkSync(aside); } catch { /* 新しい鍵がある。aside は調べられるよう残す */ }
		const now = readLock(path);
		return { ok: false, existing: now, judged: judgeLock(now, { now: opts.now, alive: opts.alive }) };
	}
	const next = { ...existing, pid: body.pid, owner: opts.owner, updatedAt: nowIso, host: body.host };
	const tmp = `${path}.${process.pid}.next`;
	writeFileSync(tmp, JSON.stringify(next, null, '\t'));
	try {
		linkSync(tmp, path);
	} catch {
		// 退かしたあいだに別の実行が新しい鍵を作った
		const now = readLock(path);
		return { ok: false, existing: now, judged: judgeLock(now, { now: opts.now, alive: opts.alive }) };
	} finally {
		try { unlinkSync(tmp); } catch { /* 消えていてよい */ }
		try { unlinkSync(aside); } catch { /* 消えていてよい */ }
	}
	return { ok: true, lock: next, tookOver: true, previous: existing };
}

/** 鍵の段を書き換える（持ち主のときだけ） */
export function updateLock(path, patch, { pid = process.pid } = {}) {
	const lock = readLock(path);
	if (lock == null || lock.broken) return false;
	if (lock.kind === 'auto' && lock.pid !== pid) return false;
	writeAtomic(path, JSON.stringify({ ...lock, ...patch, updatedAt: new Date().toISOString() }, null, '\t'));
	return true;
}

/**
 * 鍵を外す。kind / runId が合うときだけ外す（ほかの持ち主の鍵を消さない）
 * @param {string} path
 * @param {{ kind?: string, runId?: string | null, owner?: string }} expect
 */
export function releaseLock(path, expect = {}) {
	const lock = readLock(path);
	if (lock == null) return { ok: true, released: false };
	if (lock.broken) return { ok: false, reason: '鍵のファイルが読めない' };
	if (expect.kind != null && lock.kind !== expect.kind) return { ok: false, reason: `鍵の種類が違う（${lock.kind}）` };
	if (expect.runId != null && lock.runId !== expect.runId) return { ok: false, reason: `別の実行（${lock.runId}）の鍵` };
	if (expect.owner != null && lock.owner !== expect.owner) return { ok: false, reason: `持ち主が違う（${lock.owner}）` };
	rmSync(path, { force: true });
	return { ok: true, released: true };
}
