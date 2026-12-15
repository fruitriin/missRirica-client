// ライブアップデートの判断（取得済みの版の拾い直し・片付け・ロールバックの期限・失敗の報告。2.0.4）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	ORPHAN_DOWNLOAD_MS,
	addDownloadRecord,
	appendOtaLog,
	busyDownloadVersions,
	bundlesToDelete,
	canDeleteNow,
	classifyOtaError,
	clearFailure,
	completeDownloadRecord,
	DOWNLOAD_STALE_MS,
	downloadStageOf,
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
	progressIsLinear,
	progressMilestone,
	pruneDownloadRecords,
	DOWNLOAD_RETRY_DELAYS_MS,
	downloadRetryDelay,
	MANIFEST_TIMEOUT_MS,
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

test('片付け: 取得中（downloading）の版は、便りが途絶えていても 1 日経つまで消さない', () => {
	const bundles = [
		{ id: 'dl', version: 'v0', status: 'downloading' },
		{ id: 'st', version: 'v9', status: 'downloading' },
		{ id: 'orphan', version: 'v8', status: 'downloading', downloaded: new Date(NOW - ORPHAN_DOWNLOAD_MS - 1).toISOString() },
	];
	const records = [
		{ version: 'v0', variants: [], id: null, at: NOW - 60 * 1000 },
		{ version: 'v9', variants: [], id: null, at: NOW - DOWNLOAD_STALE_MS - 1 },
	];
	// 70% から先は進み具合のイベントが来ないので、便りの途絶え（60 分）だけでは消さない。1 日経った置き去りの取得だけ消す
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: null, currentVersion: 'v1', nextVersion: null, records, now: NOW }), ['orphan']);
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

test('分類できない失敗（other）も裏に回っているときは送らず、取得の途中で裏に回った失敗も送らない（MISSRIRICA-5G・5Q）', () => {
	// 5G の (b): Android で取得の途中に裏に回り「Failed to download from: …/manifest」
	assert.equal(shouldSendOtaFailure({ reason: 'other', online: true, visibilityState: 'hidden' }), false);
	assert.equal(shouldSendOtaFailure({ reason: 'other', online: true, visibilityState: 'visible' }), true);
	// 5Q: 裏に回っている間に止まっていた時間切れが、前面に戻った瞬間に起きた
	assert.equal(shouldSendOtaFailure({ reason: 'timeout', online: true, visibilityState: 'visible', hiddenDuring: true }), false);
	assert.equal(shouldSendOtaFailure({ reason: 'other', online: true, visibilityState: 'visible', hiddenDuring: true }), false);
	assert.equal(shouldSendOtaFailure({ reason: 'timeout', online: true, visibilityState: 'visible', hiddenDuring: false }), true);
	// 容量・整合性・ロールバックは端末の状態によらず送る
	assert.equal(shouldSendOtaFailure({ reason: 'disk', online: true, visibilityState: 'visible', hiddenDuring: true }), true);
	assert.equal(shouldSendOtaFailure({ reason: 'integrity', online: true, visibilityState: 'hidden' }), true);
	assert.equal(shouldSendOtaFailure({ reason: 'not-ready', online: true, visibilityState: 'hidden' }), true);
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
	// 便りが 60 分を超えて途絶えても、取得の開始から 1 日経つまでは消さない（2026-12-10。70% から先はイベントが来ないため）
	const dead = [{ version: 'v2', variants: ['io'], id: 'dl', at: NOW - 3 * HOUR, seen: NOW - DOWNLOAD_STALE_MS - 1 }];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: 'v1', currentVersion: 'v0', nextVersion: null, records: dead, now: NOW }), []);
	const orphan = [{ version: 'v2', variants: ['io'], id: 'dl', at: NOW - ORPHAN_DOWNLOAD_MS - 1, seen: NOW - DOWNLOAD_STALE_MS - 1 }];
	assert.deepEqual(bundlesToDelete(bundles, { keepIds: [], latestVersion: 'v1', currentVersion: 'v0', nextVersion: null, records: orphan, now: NOW }), ['dl']);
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

// ---- 取得の途中の片付け（2026-12-10。Android の delete() は同じ版名の取得をすべて取り消す） ----

test('片付け: JS が取得の途中（busy）なら何も消さない', () => {
	const bundles = [{ id: 'old', version: 'v0', status: 'success' }, { id: 'bad', version: 'v2', status: 'error' }];
	const base = { keepIds: [], latestVersion: null, currentVersion: 'v1', nextVersion: null, records: [], now: NOW };
	assert.deepEqual(bundlesToDelete(bundles, base).sort(), ['bad', 'old']);
	assert.deepEqual(bundlesToDelete(bundles, { ...base, busy: true }), []);
});

test('片付け: 取得中の版と同じ版名の版（失敗した版・古い取得）は消さない', () => {
	const bundles = [
		{ id: 'dl', version: 'v2', status: 'downloading', downloaded: new Date(NOW - 5 * 60 * 1000).toISOString() },
		{ id: 'bad', version: 'v2', status: 'error' },
		{ id: 'prev', version: 'v2', status: 'pending' },
		{ id: 'old', version: 'v0', status: 'success' },
	];
	const base = { keepIds: [], latestVersion: null, currentVersion: 'v1', nextVersion: null, records: [], now: NOW };
	assert.deepEqual(bundlesToDelete(bundles, base), ['old']);
	// 取得中の版が置き去り（1 日以上前に始まり、便りも無い）なら、同じ版名の版も消してよい
	const orphaned = bundles.map((b) => (b.id === 'dl' ? { ...b, downloaded: new Date(NOW - ORPHAN_DOWNLOAD_MS - 1).toISOString() } : b));
	assert.deepEqual(bundlesToDelete(orphaned, base).sort(), ['bad', 'dl', 'old', 'prev']);
});

test('片付け: list() にまだ出ていない取得（id の無い取得中の記録・JS が取得中の版名）と同じ版名も消さない', () => {
	const bundles = [{ id: 'bad', version: 'v2', status: 'error' }, { id: 'v3old', version: 'v3', status: 'error' }, { id: 'old', version: 'v0', status: 'success' }];
	const records = [{ version: 'v2', variants: ['io'], id: null, at: NOW - 30 * 1000 }];
	const base = { keepIds: [], latestVersion: null, currentVersion: 'v1', nextVersion: null, records, now: NOW };
	assert.deepEqual(bundlesToDelete(bundles, base).sort(), ['old', 'v3old']);
	assert.deepEqual(bundlesToDelete(bundles, { ...base, busyVersions: ['v3'] }), ['old']);
});

test('取得が続いている版名: downloading（置き去りを除く）・取得中の id の無い記録・extra', () => {
	const bundles = [
		{ id: 'a', version: 'v2', status: 'downloading' },
		{ id: 'b', version: 'v8', status: 'downloading', downloaded: new Date(NOW - ORPHAN_DOWNLOAD_MS - 1).toISOString() },
		{ id: 'c', version: 'v5', status: 'pending' },
	];
	const records = [
		{ version: 'v4', variants: [], id: null, at: NOW - 1000, seen: NOW - 1000 },
		{ version: 'v6', variants: [], id: null, at: NOW - DOWNLOAD_STALE_MS - 1 },
	];
	assert.deepEqual([...busyDownloadVersions(bundles, { records, now: NOW, extra: ['v7'] })].sort(), ['v2', 'v4', 'v7']);
});

test('拾い直せなかった版は、取得の途中や同じ版名の取得が続いている間はすぐには消さない', () => {
	const broken = { id: 'broken', version: 'v2', status: 'pending' };
	const quiet = { bundles: [broken], records: [{ version: 'v2', variants: ['io'], id: 'broken', at: NOW }], now: NOW };
	assert.equal(canDeleteNow(broken, quiet), true);
	assert.equal(canDeleteNow(broken, { ...quiet, busy: true }), false);
	assert.equal(canDeleteNow(broken, { ...quiet, busyVersions: ['v2'] }), false);
	assert.equal(canDeleteNow(broken, { ...quiet, bundles: [broken, { id: 'dl', version: 'v2', status: 'downloading' }] }), false);
	// 違う版名の取得は関係ない
	assert.equal(canDeleteNow(broken, { ...quiet, bundles: [broken, { id: 'dl', version: 'v3', status: 'downloading' }] }), true);
});

// ---- 取得の進み具合の読み方（2026-12-10） ----

test('進み具合を線形に読めるのは iOS と、Android のネイティブ 2.0.5 から', () => {
	assert.equal(progressIsLinear({ platform: 'ios', native: '2.0.4' }), true);
	assert.equal(progressIsLinear({ platform: 'android', native: '2.0.4' }), false);
	assert.equal(progressIsLinear({ platform: 'android', native: '2.0.5' }), true);
	assert.equal(progressIsLinear({ platform: 'android', native: '2.1.0' }), true);
	assert.equal(progressIsLinear({ platform: 'android', native: null }), false);
	assert.equal(progressIsLinear({ platform: 'web', native: '9.9.9' }), false);
});

test('進み具合の段階: 線形なら 10〜70 を 0〜100% に、71 以上は仕上げ', () => {
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 0, linear: true }), { stage: 'download', percent: 0 });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 10, linear: true }), { stage: 'download', percent: 0 });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 40, linear: true }), { stage: 'download', percent: 50 });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 70, linear: true }), { stage: 'download', percent: 100 });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 71, linear: true }), { stage: 'finish' });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 100, linear: true }), { stage: 'finish' });
});

test('進み具合の段階: 丸めている（Android 2.0.4 まで）なら 69 まではそのまま、70 は「7 割以上」、71 以上は仕上げ', () => {
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 42 }), { stage: 'download', percent: 42 });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 69, linear: false }), { stage: 'download', percent: 69 });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 70, linear: false }), { stage: 'mostly' });
	assert.deepEqual(downloadStageOf({ phase: 'download', percent: 75, linear: false }), { stage: 'finish' });
});

test('進み具合の段階: 取得の前（/check・/manifest・順番待ち）は準備', () => {
	assert.deepEqual(downloadStageOf({ phase: 'prepare' }), { stage: 'prepare' });
	assert.deepEqual(downloadStageOf(null), { stage: 'prepare' });
	assert.deepEqual(downloadStageOf({ phase: 'download' }), { stage: 'prepare' });
});

test('取得の失敗（other）は、前面・オンラインなら 5 秒・20 秒おいて 2 回まで取り直す（MISSRIRICA-5G の (a)）', () => {
	const fg = { online: true, visibilityState: 'visible' };
	assert.deepEqual([...DOWNLOAD_RETRY_DELAYS_MS], [5_000, 20_000]);
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 0, ...fg }), 5_000);
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 1, ...fg }), 20_000);
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 2, ...fg }), null, '3 回目はしない');
	// 裏に回っている・オフライン・状態が分からない（visible でない）ときは取り直さない
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 0, online: true, visibilityState: 'hidden' }), null);
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 0, online: false, visibilityState: 'visible' }), null);
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 0, online: true }), null);
	// navigator.onLine が分からない（undefined）ときはオフライン扱いにしない
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 0, visibilityState: 'visible' }), 5_000);
	// other 以外は取り直さない
	for (const reason of ['disk', 'memory', 'integrity', 'network', 'timeout', 'cancelled', 'manifest-500']) {
		assert.equal(downloadRetryDelay({ reason, attempt: 0, ...fg }), null, reason);
	}
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: -1, ...fg }), null);
	assert.equal(downloadRetryDelay({ reason: 'other', attempt: 0.5, ...fg }), null);
	// 実際の 5G の文言は other に分類される
	assert.equal(classifyOtaError(new Error('Failed to download from: https://ririca.riinswork.space/manifest')), 'other');
});

test('/manifest の時間切れは、ふつうの回線の応答（20〜45 秒）の倍以上（MISSRIRICA-5Q は 60 秒で切れていた）', () => {
	assert.ok(MANIFEST_TIMEOUT_MS > 60_000);
	assert.ok(MANIFEST_TIMEOUT_MS >= 90_000);
	assert.ok(MANIFEST_TIMEOUT_MS <= 180_000, '止まったときに長く待たせすぎない');
});
