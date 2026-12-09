// ライブアップデートの判断（取得済みの版の拾い直し・片付け・ロールバックの期限・失敗の報告。2.0.4）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	addDownloadRecord,
	appendOtaLog,
	bundlesToDelete,
	classifyOtaError,
	clearFailure,
	completeDownloadRecord,
	DOWNLOAD_STALE_MS,
	DOWNLOAD_TOUCH_INTERVAL_MS,
	dropPendingRecord,
	FAILURE_GIVE_UP_COUNT,
	failureState,
	formatOtaLogEntry,
	normalizeDownloadRecords,
	normalizeFailures,
	OTA_LOG_KEEP,
	otaFailureTitle,
	pickAdoptableBundle,
	progressMilestone,
	pruneDownloadRecords,
	recordFailure,
	sanitizeOtaMessage,
	shouldSendOtaFailure,
	sizeBucket,
	takeReportSlot,
	touchDownloadRecord,
} from '../../src/shell/ota-state.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);

// ---- ロールバックした版の除外 ----

test('2.0.3 までの版名だけの一覧は「今 1 回失敗した」とみなす', () => {
	assert.deepEqual(normalizeFailures(['2.0.3+ota.1'], NOW), [{ version: '2.0.3+ota.1', count: 1, at: NOW }]);
	assert.deepEqual(normalizeFailures(null, NOW), []);
	assert.deepEqual(normalizeFailures([{ version: 'a', count: 2, at: 5 }, 3, {}, ''], NOW), [{ version: 'a', count: 2, at: 5 }]);
});

test('1 回目の失敗は 24 時間、2 回目は 3 日、3 回目は 7 日待ち、4 回目で打ち切る', () => {
	let list = recordFailure([], 'v1', NOW);
	assert.deepEqual(failureState(list, 'v1', NOW + 23 * HOUR), { blocked: true, retryAt: NOW + DAY, count: 1 });
	assert.equal(failureState(list, 'v1', NOW + DAY).blocked, false);
	list = recordFailure(list, 'v1', NOW + DAY);
	assert.equal(failureState(list, 'v1', NOW + DAY + 2 * DAY).blocked, true);
	assert.equal(failureState(list, 'v1', NOW + DAY + 3 * DAY).blocked, false);
	list = recordFailure(list, 'v1', NOW + 4 * DAY);
	assert.equal(failureState(list, 'v1', NOW + 4 * DAY + 6 * DAY).blocked, true);
	assert.equal(failureState(list, 'v1', NOW + 4 * DAY + 7 * DAY).blocked, false);
	list = recordFailure(list, 'v1', NOW + 11 * DAY);
	assert.equal(list[0].count, FAILURE_GIVE_UP_COUNT);
	assert.deepEqual(failureState(list, 'v1', NOW + 365 * DAY), { blocked: true, retryAt: null, count: 4 });
});

test('一覧に無い版は取ってよい・起動できた版は外す・最大 10 件', () => {
	assert.deepEqual(failureState([], 'x', NOW), { blocked: false, retryAt: null, count: 0 });
	const list = recordFailure(recordFailure([], 'a', NOW), 'b', NOW);
	assert.deepEqual(clearFailure(list, 'a').map((f) => f.version), ['b']);
	let many = [];
	for (let i = 0; i < 12; i++) many = recordFailure(many, `v${i}`, NOW);
	assert.equal(many.length, 10);
	assert.equal(many[0].version, 'v2');
});

// ---- 取得の記録と拾い直し ----

test('取得の記録: 始めたときに id なし、終わったら id を入れる、失敗したら外す', () => {
	let r = addDownloadRecord([], { version: 'v2', variants: ['io', 'mistems'] }, NOW);
	assert.deepEqual(r, [{ version: 'v2', variants: ['io', 'mistems'], id: null, at: NOW, seen: NOW }]);
	assert.equal(completeDownloadRecord(r, 'v2', 'b1')[0].id, 'b1');
	assert.equal(r[0].id, null, '元の配列は書き換えない');
	assert.deepEqual(dropPendingRecord(r, 'v2'), []);
	assert.deepEqual(dropPendingRecord(completeDownloadRecord(r, 'v2', 'b1'), 'v2').length, 1, 'id のある記録は外さない');
	// 7 日より古い記録・壊れた記録は捨てる
	r = normalizeDownloadRecords([{ version: 'old', variants: [], id: 'x', at: NOW - 8 * DAY }, { version: 'v', variants: ['a', 1], at: NOW }, null], NOW);
	assert.deepEqual(r, [{ version: 'v', variants: ['a'], id: null, at: NOW, seen: NOW }]);
});

test('取得の途中で読み直された版（id の記録が無い）を、同じ版の記録の variant で拾い直す', () => {
	const records = [{ version: 'v2', variants: ['2026.11.1', 'io'], id: null, at: NOW - 30 * 60 * 1000 }];
	const bundles = [
		{ id: 'builtin', version: '2.0.4', status: 'success' },
		{ id: 'cur', version: 'v1', status: 'success' },
		{ id: 'b2', version: 'v2', status: 'pending', downloaded: '2026-12-08T11:30:00Z' },
	];
	const { adopt, waiting } = pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: 'cur', records, now: NOW });
	assert.equal(adopt?.id, 'b2');
	assert.equal(waiting, false);
});

test('variant が足りない・中身が分からない・失敗した版は拾い直さない', () => {
	const bundles = [
		{ id: 'b2', version: 'v2', status: 'pending' },
		{ id: 'b3', version: 'v2', status: 'error' },
		{ id: 'b4', version: 'v3', status: 'pending' },
	];
	const records = [{ version: 'v2', variants: ['2026.11.1'], id: 'b2', at: NOW }];
	assert.equal(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records, now: NOW }).adopt, null);
	assert.equal(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records: [], now: NOW }).adopt, null);
	assert.equal(pickAdoptableBundle(bundles, { version: 'v3', needed: [], currentId: null, records, now: NOW }).adopt, null, 'v3 は記録が無い');
	assert.equal(pickAdoptableBundle(bundles, { version: 'v2', needed: [], currentId: 'b2', records, now: NOW }).adopt, null, '今の版は選ばない');
});

test('同じ版を取得中（15 分以内）なら待つ。古い取得中は待たない', () => {
	const bundles = [{ id: 'b2', version: 'v2', status: 'downloading' }];
	const fresh = [{ version: 'v2', variants: ['io'], id: null, at: NOW - 5 * 60 * 1000 }];
	assert.deepEqual(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records: fresh, now: NOW }), { adopt: null, waiting: true });
	const stale = [{ version: 'v2', variants: ['io'], id: null, at: NOW - DOWNLOAD_STALE_MS - 1 }];
	assert.deepEqual(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records: stale, now: NOW }), { adopt: null, waiting: false });
});

test('複数あれば新しく取得したものを選ぶ', () => {
	const bundles = [
		{ id: 'old', version: 'v2', status: 'pending', downloaded: '2026-12-08T09:00:00Z' },
		{ id: 'new', version: 'v2', status: 'pending', downloaded: '2026-12-08T11:00:00Z' },
	];
	const records = [
		{ version: 'v2', variants: ['io'], id: 'old', at: NOW },
		{ version: 'v2', variants: ['io'], id: 'new', at: NOW },
	];
	assert.equal(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records, now: NOW }).adopt.id, 'new');
});

test('言語が足りないバンドルは拾い直さない（langs が null の旧記録は全言語入りとみなす）', () => {
	const bundles = [
		{ id: 'ja-only', version: 'v2', status: 'pending', downloaded: '2026-12-08T11:00:00Z' },
		{ id: 'legacy-all', version: 'v2', status: 'pending', downloaded: '2026-12-08T10:00:00Z' },
	];
	const records = [
		{ version: 'v2', variants: ['io'], langs: ['ja-JP'], id: 'ja-only', at: NOW },
		{ version: 'v2', variants: ['io'], langs: null, id: 'legacy-all', at: NOW },
	];
	assert.equal(
		pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], neededLangs: ['ja-JP'], currentId: null, records, now: NOW }).adopt.id,
		'ja-only',
	);
	assert.equal(
		pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], neededLangs: ['ja-JP', 'en-US'], currentId: null, records, now: NOW }).adopt.id,
		'legacy-all',
	);
	assert.equal(
		pickAdoptableBundle([bundles[0]], { version: 'v2', needed: ['io'], neededLangs: ['ja-JP', 'en-US'], currentId: null, records, now: NOW }).adopt,
		null,
	);
});

// ---- 片付け ----

test('片付け: 最後の /check の版の取得済みの版は拾い直す候補として残す', () => {
	const bundles = [
		{ id: 'builtin', version: '2.0.4' },
		{ id: 'cur', version: 'v1', status: 'success' },
		{ id: 'old', version: 'v0', status: 'success' },
		{ id: 'cand', version: 'v2', status: 'pending' },
		{ id: 'bad', version: 'v2', status: 'error' },
	];
	const records = [{ version: 'v2', variants: ['io'], id: 'cand', at: NOW }];
	const del = bundlesToDelete(bundles, { keepIds: ['builtin', 'cur', null], latestVersion: 'v2', currentVersion: 'v1', nextVersion: null, records, now: NOW });
	assert.deepEqual(del.sort(), ['bad', 'old']);
});

test('片付け: 今の版か次の版がすでに最新なら、同じ版のほかの取得済みの版は消す', () => {
	const bundles = [
		{ id: 'cur', version: 'v2', status: 'success' },
		{ id: 'dup', version: 'v2', status: 'pending' },
	];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: ['cur'], latestVersion: 'v2', currentVersion: 'v2', nextVersion: null, records: [], now: NOW }), ['dup']);
	const withNext = [{ id: 'cur', version: 'v1' }, { id: 'nx', version: 'v2', status: 'pending' }, { id: 'dup', version: 'v2', status: 'pending' }];
	assert.deepEqual(bundlesToDelete(withNext, { keepIds: ['cur', 'nx'], latestVersion: 'v2', currentVersion: 'v1', nextVersion: 'v2', records: [], now: NOW }), ['dup']);
});

test('片付け: 取得中（15 分以内）の版は消さない', () => {
	const bundles = [{ id: 'dl', version: 'v0', status: 'downloading' }, { id: 'st', version: 'v9', status: 'downloading' }];
	const records = [
		{ version: 'v0', variants: [], id: null, at: NOW - 60 * 1000 },
		{ version: 'v9', variants: [], id: null, at: NOW - DOWNLOAD_STALE_MS - 1 },
	];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: null, currentVersion: 'v1', nextVersion: null, records, now: NOW }), ['st']);
});

test('記録の整理: 残っているバンドルの記録と、取得中・拾い直し待ちの id の無い記録だけ残す', () => {
	const records = [
		{ version: 'v1', variants: [], id: 'gone', at: NOW },
		{ version: 'v2', variants: [], id: 'b2', at: NOW },
		{ version: 'v3', variants: ['io'], id: null, at: NOW - DAY }, // 取得の途中で読み直され、あとで v3 が取得済みになった
		{ version: 'v4', variants: [], id: null, at: NOW - DAY }, // 取得が止まったまま
		{ version: 'v5', variants: [], id: null, at: NOW - 60 * 1000 }, // 取得中
	];
	const bundles = [{ id: 'b2', version: 'v2' }, { id: 'b3', version: 'v3' }];
	assert.deepEqual(pruneDownloadRecords(records, bundles, NOW).map((r) => r.version), ['v2', 'v3', 'v5']);
});

// ---- 失敗の分類と報告 ----

test('失敗の分類', () => {
	assert.equal(classifyOtaError(new Error('Insufficient disk space. Available: 1, Required: 2')), 'disk');
	assert.equal(classifyOtaError('insufficient_disk_space'), 'disk');
	assert.equal(classifyOtaError(new Error('Out of memory during download: x')), 'memory');
	assert.equal(classifyOtaError('low_memory'), 'memory');
	assert.equal(classifyOtaError(new Error('manifest を取得できませんでした（403）')), 'manifest-403');
	assert.equal(classifyOtaError(new Error('encrypted bytes do not match the signed checksum')), 'integrity');
	assert.equal(classifyOtaError(new Error('The request timed out.')), 'timeout');
	assert.equal(classifyOtaError(new Error('The network connection was lost.')), 'network');
	assert.equal(classifyOtaError(new TypeError('Load failed')), 'network');
	assert.equal(classifyOtaError(new Error('java.net.UnknownHostException')), 'network');
	assert.equal(classifyOtaError(new Error('/storage/emulated/0/x: something odd')), 'other', 'パスの storage を容量不足と取り違えない');
	assert.equal(classifyOtaError(null), 'other');
});

test('通信の失敗は、オフライン・裏に回っているときは送らない', () => {
	assert.equal(shouldSendOtaFailure({ reason: 'network', online: false, visibilityState: 'visible' }), false);
	assert.equal(shouldSendOtaFailure({ reason: 'timeout', online: true, visibilityState: 'hidden' }), false);
	assert.equal(shouldSendOtaFailure({ reason: 'network', online: true, visibilityState: 'visible' }), true);
	assert.equal(shouldSendOtaFailure({ reason: 'disk', online: false, visibilityState: 'hidden' }), true);
	assert.equal(shouldSendOtaFailure({ reason: 'not-ready', online: true, visibilityState: 'visible' }), true);
});

test('同じ失敗は 24 時間に 1 回まで・古い記録は捨てる', () => {
	let slot = takeReportSlot({}, 'download|v2|disk', NOW);
	assert.equal(slot.ok, true);
	slot = takeReportSlot(slot.log, 'download|v2|disk', NOW + 23 * HOUR);
	assert.equal(slot.ok, false);
	slot = takeReportSlot(slot.log, 'download|v2|network', NOW + 23 * HOUR);
	assert.equal(slot.ok, true, '分類が違えば送る');
	slot = takeReportSlot(slot.log, 'download|v2|disk', NOW + 25 * HOUR);
	assert.equal(slot.ok, true);
	const pruned = takeReportSlot({ old: NOW - 8 * DAY, bad: 'x' }, 'k', NOW).log;
	assert.deepEqual(Object.keys(pruned), ['k']);
	assert.equal(takeReportSlot(null, 'k', NOW).ok, true);
});

test('進み具合のパンくずは 25% ごと', () => {
	assert.equal(progressMilestone(null, 0), 0);
	assert.equal(progressMilestone(0, 10), null);
	assert.equal(progressMilestone(0, 30), 25);
	assert.equal(progressMilestone(25, 80), 75);
	assert.equal(progressMilestone(75, 100), 100);
	assert.equal(progressMilestone(100, 100), null);
	assert.equal(progressMilestone(null, Number.NaN), null);
});

test('文言から端末のパス（コンテナの UUID）と URL のクエリを伏せる', () => {
	const msg = 'Failed at /var/mobile/Containers/Data/Application/0A1B2C3D-1111-2222-3333-444455556666/Library/NoCloud/ionic_built_snapshots/abc/index.html because https://u.example/files/aa?k=prod-1 failed';
	const out = sanitizeOtaMessage(msg);
	assert.ok(!out.includes('0A1B2C3D'), out);
	assert.ok(!out.includes('Containers'), out);
	assert.ok(out.includes('<path>/index.html'), out);
	assert.ok(out.includes('https://u.example/files/aa failed'), out);
	assert.equal(sanitizeOtaMessage('x'.repeat(400)).length, 301);
	assert.equal(sanitizeOtaMessage('/data/user/0/space.riinswork.missririca/files/versions/xyz'), '<path>/xyz');
});

test('大きさの区分・題名・控え', () => {
	assert.equal(sizeBucket(5 * 1024 * 1024), '<10MB');
	assert.equal(sizeBucket(410 * 1024 * 1024), '200-500MB');
	assert.equal(sizeBucket(Number.NaN), 'unknown');
	assert.equal(otaFailureTitle('download', 'disk'), 'ライブアップデートの取得に失敗しました（disk）');
	assert.equal(otaFailureTitle('rollback', 'not-ready'), 'ライブアップデートの版を開けず、前の版に戻しました');
	let log = [];
	for (let i = 0; i < OTA_LOG_KEEP + 5; i++) log = appendOtaLog(log, { t: NOW, msg: `m${i}`, data: {} });
	assert.equal(log.length, OTA_LOG_KEEP);
	assert.equal(log[0].msg, 'm5');
	assert.equal(formatOtaLogEntry({ t: NOW, msg: 'download start', data: { version: 'v2', variants: ['io', 'mistems'], files: 3 } }),
		'2026-12-08T12:00:00.000Z download start version=v2 variants=io,mistems files=3');
});

// ---- コードレビューの指摘（2026-12-08） ----

test('M1: 取得の開始から 15 分を超えても、取得中（最後の便りから 60 分以内）の版は消さず、2 本目も始めない', () => {
	const bundles = [{ id: 'dl', version: 'v2', status: 'downloading' }];
	const started = [{ version: 'v2', variants: ['io'], id: null, at: NOW - 40 * 60 * 1000 }];
	assert.ok(DOWNLOAD_STALE_MS >= 60 * 60 * 1000);
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: 'v1', currentVersion: 'v0', nextVersion: null, records: started, now: NOW }), []);
	assert.equal(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records: started, now: NOW }).waiting, true);
	// 開始が 2 時間前でも、進み具合の便り（seen）が新しければ取得中
	const slow = [{ version: 'v2', variants: ['io'], id: 'dl', at: NOW - 2 * HOUR, seen: NOW - 5 * 60 * 1000 }];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: 'v1', currentVersion: 'v0', nextVersion: null, records: slow, now: NOW }), []);
	assert.equal(pickAdoptableBundle(bundles, { version: 'v2', needed: ['io'], currentId: null, records: slow, now: NOW }).waiting, true);
	// 便りが 60 分を超えて途絶えたら止まったとみなす
	const dead = [{ version: 'v2', variants: ['io'], id: 'dl', at: NOW - 3 * HOUR, seen: NOW - DOWNLOAD_STALE_MS - 1 }];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: 'v1', currentVersion: 'v0', nextVersion: null, records: dead, now: NOW }), ['dl']);
});

test('M1: 進み具合のイベントで、id の無い記録に id を入れ、seen は 1 分ごとに進める', () => {
	let records = addDownloadRecord([], { version: 'v2', variants: ['io'] }, NOW);
	records = touchDownloadRecord(records, { id: 'b2', version: 'v2' }, NOW + 1000);
	assert.equal(records[0].id, 'b2');
	assert.equal(records[0].seen, NOW + 1000);
	assert.equal(touchDownloadRecord(records, { id: 'b2', version: 'v2' }, NOW + 30 * 1000), null, '1 分以内は書かない');
	const later = touchDownloadRecord(records, { id: 'b2', version: 'v2' }, NOW + 1000 + DOWNLOAD_TOUCH_INTERVAL_MS);
	assert.equal(later[0].seen, NOW + 1000 + DOWNLOAD_TOUCH_INTERVAL_MS);
	assert.equal(later[0].at, NOW, 'at（開始）は変えない');
	assert.equal(touchDownloadRecord(records, { id: 'other', version: 'v9' }, NOW), null, '記録の無い取得は書かない');
	assert.equal(touchDownloadRecord(records, { id: undefined, version: 'v2' }, NOW), null);
	// 進み具合で id が入ったあとの完了は、古い id の無い記録を取り違えない
	const withOld = [{ version: 'v2', variants: ['x'], id: null, at: NOW - DAY, seen: NOW - DAY }, ...later];
	assert.deepEqual(completeDownloadRecord(withOld, 'v2', 'b2').map((r) => r.id), [null, 'b2']);
});

test('L2: 除外中・打ち切りの版の取得済みの版は、拾い直す候補として残さない', () => {
	const bundles = [{ id: 'cur', version: 'v1' }, { id: 'cand', version: 'v2', status: 'pending' }];
	const records = [{ version: 'v2', variants: ['io'], id: 'cand', at: NOW }];
	const base = { keepIds: ['cur'], latestVersion: 'v2', currentVersion: 'v1', nextVersion: null, records, now: NOW };
	assert.deepEqual(bundlesToDelete(bundles, base), []);
	assert.deepEqual(bundlesToDelete(bundles, { ...base, latestBlocked: true }), ['cand']);
});

test('L4: id の無い記録は、取得を始める前からあったバンドルに当てない', () => {
	const records = [{ version: 'v2', variants: ['io'], id: null, at: NOW }];
	const older = { id: 'old', version: 'v2', status: 'pending', downloaded: new Date(NOW - HOUR).toISOString() };
	const newer = { id: 'new', version: 'v2', status: 'pending', downloaded: new Date(NOW + 5 * 60 * 1000).toISOString() };
	assert.equal(pickAdoptableBundle([older], { version: 'v2', needed: ['io'], currentId: null, records, now: NOW }).adopt, null);
	assert.equal(pickAdoptableBundle([older, newer], { version: 'v2', needed: ['io'], currentId: null, records, now: NOW }).adopt.id, 'new');
	// 時刻の分からないバンドル（形式が違う）は従来どおり当てる
	assert.equal(pickAdoptableBundle([{ id: 'x', version: 'v2', status: 'pending', downloaded: '' }], { version: 'v2', needed: ['io'], currentId: null, records, now: NOW }).adopt.id, 'x');
});

test('L5: OOM は大文字の単語だけ（room・zoom に当たらない）', () => {
	assert.equal(classifyOtaError(new Error('java.lang.OutOfMemoryError')), 'memory');
	assert.equal(classifyOtaError(new Error('killed by OOM')), 'memory');
	assert.equal(classifyOtaError(new Error('no room left in the zoom view')), 'other');
	assert.equal(classifyOtaError(new Error('broom')), 'other');
});
