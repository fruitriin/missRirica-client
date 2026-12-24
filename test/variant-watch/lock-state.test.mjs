// variant-watch の鍵と、落ちたあとの再開・巻き戻しの決め方（Plan 0010 項目 1 の表）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, judgeLock, readLock, releaseLock, updateLock } from '../../script/variant-watch/lib/lock.mjs';
import { decideRecovery, markCompleted, stagesFrom } from '../../script/variant-watch/lib/state.mjs';

function tmp() {
	return mkdtempSync(join(tmpdir(), 'vw-lock-'));
}

test('鍵: 取る → 使用中なら取れない → 外す', () => {
	const dir = tmp();
	try {
		const path = join(dir, 'lock');
		const a = acquireLock(path, { kind: 'auto', owner: 'variant-watch', runId: 'r1', stage: 'collect' });
		assert.equal(a.ok, true);
		const b = acquireLock(path, { kind: 'manual', owner: '対話のセッション' });
		assert.equal(b.ok, false);
		assert.equal(b.judged.state, 'busy');
		assert.equal(updateLock(path, { stage: 'build' }), true);
		assert.equal(readLock(path).stage, 'build');
		assert.equal(releaseLock(path, { kind: 'manual' }).ok, false, '種類が違えば外さない');
		assert.equal(releaseLock(path, { kind: 'auto', runId: 'r1' }).released, true);
		assert.equal(readLock(path), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('鍵: 落ちた auto の実行は takeOver のときだけ引き継ぐ。対話のセッションの鍵は引き継がない', () => {
	const dir = tmp();
	try {
		const path = join(dir, 'lock');
		const dead = () => false;
		writeFileSync(path, JSON.stringify({ kind: 'auto', owner: 'variant-watch', pid: 999999, runId: 'old', startedAt: new Date().toISOString() }));
		assert.equal(acquireLock(path, { kind: 'auto', owner: 'vw', alive: dead }).ok, false);
		const took = acquireLock(path, { kind: 'auto', owner: 'vw', alive: dead, takeOver: true });
		assert.equal(took.ok, true);
		assert.equal(took.tookOver, true);
		assert.equal(took.lock.runId, 'old', '元の実行の runId を残す');
		writeFileSync(path, JSON.stringify({ kind: 'manual', owner: '対話', pid: null, startedAt: new Date().toISOString() }));
		assert.equal(acquireLock(path, { kind: 'auto', owner: 'vw', alive: dead, takeOver: true }).ok, false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('鍵: 12 時間を超えた鍵は「放置された作業」として印を付ける（壊さない）', () => {
	const now = Date.parse('2026-12-19T13:00:00Z');
	const old = { kind: 'manual', owner: '対話', startedAt: '2026-12-18T23:00:00Z' };
	assert.deepEqual(judgeLock(old, { now }), { state: 'busy', reason: '対話のセッション（対話）が持っている', abandoned: true });
	assert.equal(judgeLock({ ...old, startedAt: '2026-12-19T12:00:00Z' }, { now }).abandoned, false);
	assert.equal(judgeLock({ kind: 'auto', pid: 1, startedAt: '2026-12-19T12:00:00Z' }, { now, alive: () => true }).state, 'busy');
	assert.equal(judgeLock({ broken: true }, { now }).state, 'busy');
	assert.equal(judgeLock(null).state, 'free');
});

test('再開の表: 落ちた段ごとに、戻すか続きから進めるか', () => {
	const base = { phase: 'running', targets: [] };
	assert.deepEqual(decideRecovery(null), { action: 'fresh' });
	assert.deepEqual(decideRecovery({ ...base, phase: 'done' }), { action: 'fresh' });
	for (const stage of ['collect', 'build', 'verify']) {
		assert.equal(decideRecovery({ ...base, stage, completed: stage === 'collect' ? [] : ['collect'] }).action, 'rollback', stage);
	}
	assert.deepEqual(pick(decideRecovery({ ...base, completed: ['collect', 'build', 'verify', 'push'] })), { action: 'resume', from: 'commit' });
	assert.deepEqual(pick(decideRecovery({ ...base, completed: ['collect', 'build', 'verify', 'push', 'commit'] })), { action: 'resume', from: 'publish' });
	assert.deepEqual(pick(decideRecovery({ ...base, completed: ['collect', 'build', 'verify', 'push', 'commit', 'publish'] })), { action: 'resume', from: 'check' });
	assert.deepEqual(pick(decideRecovery({ ...base, completed: ['collect', 'build', 'verify', 'push', 'commit', 'publish', 'check'] })), { action: 'resume', from: 'report' });
	assert.equal(decideRecovery({ ...base, dryRun: true, completed: ['collect'] }).action, 'rollback');
	// 統合の衝突を Claude が解くのを待っている
	assert.deepEqual(decideRecovery({ ...base, phase: 'awaiting-conflict', stage: 'build', targets: [{ flavor: 'io', status: 'conflict' }] }), { action: 'await-conflict', flavor: 'io' });
	assert.deepEqual(stagesFrom('publish'), ['publish', 'check', 'report']);
	assert.deepEqual(stagesFrom('finish'), []);
	assert.deepEqual(markCompleted(markCompleted({ completed: [] }, 'push'), 'push').completed, ['push']);
});

function pick(r) {
	return { action: r.action, from: r.from };
}

test('段の実行: 落ちた段の続きから再開し、終えた段はやり直さない', async () => {
	const { runStages } = await import('../../script/variant-watch/lib/state.mjs');
	const calls = [];
	const saved = [];
	const impl = Object.fromEntries(['collect', 'build', 'verify', 'push', 'commit', 'publish', 'check', 'report'].map((s) => [s, async (st) => {
		calls.push(s);
		return st;
	}]));
	const save = (st) => saved.push(st);
	// 1 回目: commit の直後で落ちる
	await assert.rejects(runStages({ phase: 'running', completed: [] }, impl, { save, failAfter: 'commit' }), /commit の直後/);
	assert.deepEqual(calls, ['collect', 'build', 'verify', 'push', 'commit']);
	const last = saved.at(-1);
	assert.deepEqual(last.completed, ['collect', 'build', 'verify', 'push', 'commit']);
	// 2 回目: 残っている state から決めた段の続きだけを実行する
	const recovery = decideRecovery(last);
	assert.equal(recovery.from, 'publish');
	calls.length = 0;
	const done = await runStages(last, impl, { save, from: recovery.from });
	assert.deepEqual(calls, ['publish', 'check', 'report']);
	assert.equal(done.completed.length, 8);
	// halt を返した段で止まる（統合の衝突待ち）
	calls.length = 0;
	const halted = await runStages({ phase: 'running', completed: ['collect'] }, { ...impl, build: async (st) => ({ ...st, phase: 'awaiting-conflict', halt: '衝突' }) }, { save });
	assert.equal(halted.halt, '衝突');
	assert.ok(!halted.completed.includes('build'));
});

test('鍵の引き継ぎは 1 つだけが取れ、退かした鍵や一時ファイルを残さない（コードレビュー L1）', async () => {
	const { readdirSync } = await import('node:fs');
	const dir = tmp();
	try {
		const path = join(dir, 'lock');
		writeFileSync(path, JSON.stringify({ kind: 'auto', owner: 'variant-watch', pid: 999999, runId: 'old', startedAt: new Date().toISOString() }));
		const alive = (pid) => pid === 111;
		const a = acquireLock(path, { kind: 'auto', owner: 'vw', alive, takeOver: true, pid: 111 });
		assert.equal(a.ok, true);
		const b = acquireLock(path, { kind: 'auto', owner: 'vw', alive, takeOver: true, pid: 222 });
		assert.equal(b.ok, false, '引き継いだ実行が生きていれば、2 つ目は取れない');
		assert.equal(readLock(path).pid, 111);
		assert.deepEqual(readdirSync(dir), ['lock']);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('再開の表: push の段の途中・配信待ち（コードレビュー M1・M3・M4）', () => {
	const base = { phase: 'running', completed: ['collect', 'build', 'verify'], stage: 'push' };
	assert.deepEqual(pick(decideRecovery({ ...base, targets: [{ status: 'pushed' }, { status: 'verified' }] })), { action: 'resume', from: 'push' });
	assert.equal(decideRecovery({ ...base, targets: [{ status: 'verified' }] }).action, 'rollback');
	const pushed = [{ status: 'pushed' }];
	const held = decideRecovery({ phase: 'held', resumeFrom: 'publish', heldReason: 'シェルの更新', completed: ['collect', 'build', 'verify', 'push', 'commit'], targets: pushed });
	assert.deepEqual(pick(held), { action: 'resume', from: 'publish' });
	assert.equal(held.held, true);
	assert.deepEqual(pick(decideRecovery({ phase: 'held', resumeFrom: 'check', completed: ['collect', 'build', 'verify', 'push', 'commit', 'publish'], targets: pushed, published: [{ native: '2.0.6', version: '2.0.6+ota.0.2' }] })), { action: 'resume', from: 'check' });
});

test('再開の表: 配った版も push したものも無い配信待ちは、最初からやり直す（2026-12-19 の初回の実行）', () => {
	const st = { phase: 'held', resumeFrom: 'check', heldReason: '/check が NG', completed: ['collect', 'build', 'verify', 'push', 'commit', 'publish'], published: [], targets: [{ status: 'failed' }, { status: 'failed' }] };
	assert.equal(decideRecovery(st).action, 'rollback');
	// push したものがあれば、配る前でも続きから（publish からやり直す）
	assert.equal(decideRecovery({ ...st, resumeFrom: 'publish', targets: [{ status: 'pushed' }] }).action, 'resume');
});

test('再開の表: 確認の段（review）の判断待ちは続きを待つ（判断が済んで needs-review が無くなっても continue を待つ）', () => {
	const st = { runId: 'r', phase: 'awaiting-review', stage: 'build', completed: ['collect'], targets: [{ flavor: 'ltn', status: 'needs-review' }, { flavor: 'io', status: 'built' }] };
	assert.deepEqual(decideRecovery(st), { action: 'await-review', flavors: ['ltn'] });
	assert.deepEqual(decideRecovery({ ...st, targets: [{ flavor: 'ltn', status: 'planned' }] }), { action: 'await-review', flavors: [] });
	assert.equal(decideRecovery({ ...st, dryRun: true }).action, 'rollback', '試しの実行は戻す');
});
