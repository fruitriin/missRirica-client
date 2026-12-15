// ライブアップデート（live-update.js）の判断のうち、プラグインにも画面にも依存しない部分（2.0.4）。
// node --test で確かめる（test/shell/ota-state.test.mjs）。
//
// 2026-12-05 の調査（OTA を取り込めずに同梱のまま動く端末が毎時 5 台前後あった）を受けて足したもの:
//   - 取得済みの版を拾い直す（pickAdoptableBundle）: 取得の途中で画面が読み直されると、プラグインは取得を終えても
//     JS の側で next() が呼ばれず、取得済みの版が使われないまま片付けで消されていた
//   - 片付けで拾い直す候補を消さない（bundlesToDelete）
//   - ロールバックした版の除外に期限を付ける（failure*）。以前は一度戻された版を二度と取らなかった
//   - 取得の失敗・ロールバックの報告の分類と送りすぎの抑え（classifyOtaError・shouldSendOtaFailure・takeReportSlot）

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// ---- ロールバックした版の除外（ririca:otaFailed） ----------------------------------------------

/**
 * ロールバックした版をもう一度試すまでの待ち時間（失敗の回数ごと）。
 *   - 1 回目は 24 時間: ロールバックの原因には一過性のもの（起動の途中で通信が遅かった・裏に回された・
 *     アプリを強制終了された）がある。本当に壊れた版なら、1 日のうちに取り下げか直した版が出ることが多い
 *   - 2 回目は 3 日、3 回目は 7 日: 失敗のたびに利用者は起動の画面で 20 秒ほど待たされる（appReadyTimeout）ので、間を空ける
 *   - 4 回目の失敗で、その版はもう取らない（この端末とこの版の組み合わせで確かに起動できない。次の版か取り下げを待つ）
 */
export const FAILURE_RETRY_DELAYS_MS = [1 * DAY, 3 * DAY, 7 * DAY];
export const FAILURE_GIVE_UP_COUNT = FAILURE_RETRY_DELAYS_MS.length + 1;
const FAILURE_KEEP = 10;

/**
 * 保存された一覧を { version, count, at } の配列にそろえる。
 * 2.0.3 までのシェルは版名の文字列だけを保存していた。その版は「今 1 回失敗した」とみなす（at は now）
 * @param {unknown} saved
 * @param {number} now
 * @returns {{ version: string, count: number, at: number }[]}
 */
export function normalizeFailures(saved, now) {
	if (!Array.isArray(saved)) return [];
	const out = [];
	for (const item of saved) {
		if (typeof item === 'string' && item !== '') out.push({ version: item, count: 1, at: now });
		else if (item != null && typeof item === 'object' && typeof item.version === 'string' && item.version !== '') {
			const count = Number.isInteger(item.count) && item.count > 0 ? item.count : 1;
			const at = Number.isFinite(item.at) ? item.at : now;
			out.push({ version: item.version, count, at });
		}
	}
	return out.slice(-FAILURE_KEEP);
}

/** 失敗を 1 回足した一覧（同じ版なら回数を増やす）。新しいものを末尾に、最大 10 件 */
export function recordFailure(list, version, now) {
	const prev = list.find((f) => f.version === version);
	const rest = list.filter((f) => f.version !== version);
	return [...rest, { version, count: (prev?.count ?? 0) + 1, at: now }].slice(-FAILURE_KEEP);
}

/** その版を一覧から外す（起動できた版） */
export function clearFailure(list, version) {
	return list.filter((f) => f.version !== version);
}

/**
 * その版をいま取ってよいか。
 * @returns {{ blocked: boolean, retryAt: number | null, count: number }}
 *   blocked が true で retryAt が null なら、もう取らない（失敗が FAILURE_GIVE_UP_COUNT 回に達した）
 */
export function failureState(list, version, now) {
	const f = list.find((x) => x.version === version);
	if (f == null) return { blocked: false, retryAt: null, count: 0 };
	if (f.count >= FAILURE_GIVE_UP_COUNT) return { blocked: true, retryAt: null, count: f.count };
	const delay = FAILURE_RETRY_DELAYS_MS[Math.min(f.count, FAILURE_RETRY_DELAYS_MS.length) - 1];
	const retryAt = f.at + delay;
	return { blocked: now < retryAt, retryAt, count: f.count };
}

// ---- 取得の記録と、取得済みの版の拾い直し（ririca:otaDownloads） -----------------------------------

/**
 * 取得中とみなす長さ。取得の記録の最後の便り（seen: 取得の開始か、進み具合のイベントを受けた時刻）からこれより経った
 * 「取得中」の版は、途中で止まったとみなす。低速の回線や Android の数百 MB の取得は 15 分を超えることがあり、
 * 取得の途中で画面が読み直されると、次の画面がイベントを受けるまで seen が進まないので、長めに 60 分とする
 */
export const DOWNLOAD_STALE_MS = 60 * 60 * 1000;
/** 進み具合で記録の seen を書き直す間隔（localStorage への書き込みを間引く） */
export const DOWNLOAD_TOUCH_INTERVAL_MS = 60 * 1000;
const RECORD_KEEP_MS = 7 * DAY;
const RECORD_KEEP = 20;

/**
 * 取得の記録（{ version, variants, id, at, seen }）を整える。at は取得を始めた時刻、seen は最後の便り（取得中かの判定に使う）。
 * id は進み具合のイベントか取得の完了で入る（どちらも受ける前に画面が読み直されると null のまま）
 * @returns {{ version: string, variants: string[], id: string | null, at: number, seen: number }[]}
 */
export function normalizeDownloadRecords(saved, now) {
	if (!Array.isArray(saved)) return [];
	return saved
		.filter((r) => r != null && typeof r === 'object' && typeof r.version === 'string' && Array.isArray(r.variants) && Number.isFinite(r.at))
		.filter((r) => now - r.at <= RECORD_KEEP_MS)
		.map((r) => ({
			version: r.version,
			variants: r.variants.filter((v) => typeof v === 'string'),
			...(Array.isArray(r.langs) ? { langs: r.langs.filter((l) => typeof l === 'string') } : {}),
			id: typeof r.id === 'string' && r.id !== '' ? r.id : null,
			at: r.at,
			seen: Number.isFinite(r.seen) ? Math.max(r.seen, r.at) : r.at,
		}))
		.slice(-RECORD_KEEP);
}

/** 取得を始めた記録を足す（id はまだ無い）。langs が未指定・null のときは全言語入り（従来互換） */
export function addDownloadRecord(records, { version, variants, langs = null }, now) {
	return [...records, {
		version,
		variants: [...variants],
		...(Array.isArray(langs) ? { langs: [...langs] } : {}),
		id: null,
		at: now,
		seen: now,
	}].slice(-RECORD_KEEP);
}

/** 取得が終わった記録に id を入れる（同じ版の、id の無い最新の記録）。その id の記録がすでにあれば何もしない */
export function completeDownloadRecord(records, version, id) {
	const out = records.map((r) => ({ ...r }));
	if (out.some((r) => r.id === id)) return out;
	for (let i = out.length - 1; i >= 0; i--) {
		if (out[i].version === version && out[i].id == null) {
			out[i].id = id;
			break;
		}
	}
	return out;
}

/**
 * 取得の進み具合のイベント（data.bundle の id・version）で記録を更新する。id の記録があれば seen を進め、
 * 無ければ同じ版の id の無い最新の記録に id を入れる（取得中に読み直されても、どのバンドルの記録かがはっきりする）。
 * 前回の書き込みから DOWNLOAD_TOUCH_INTERVAL_MS 経っていなければ null（書き込まない）。id を新しく入れるときは間引かない
 * @returns {object[] | null}
 */
export function touchDownloadRecord(records, { id, version }, now) {
	if (typeof id !== 'string' || id === '' || typeof version !== 'string') return null;
	const out = records.map((r) => ({ ...r }));
	const byId = out.find((r) => r.id === id);
	if (byId != null) {
		if (now - seenOf(byId) < DOWNLOAD_TOUCH_INTERVAL_MS) return null;
		byId.seen = now;
		return out;
	}
	for (let i = out.length - 1; i >= 0; i--) {
		if (out[i].version === version && out[i].id == null) {
			out[i].id = id;
			out[i].seen = now;
			return out;
		}
	}
	return null;
}

/** 取得に失敗した記録を外す（同じ版の、id の無い最新の記録） */
export function dropPendingRecord(records, version) {
	for (let i = records.length - 1; i >= 0; i--) {
		if (records[i].version === version && records[i].id == null) return [...records.slice(0, i), ...records.slice(i + 1)];
	}
	return records;
}

/** id の無い記録を、取得を始める前からあったバンドルに当てないための猶予（端末の時計とバンドルの時刻のずれ） */
const RECORD_MATCH_SLACK_MS = 60 * 1000;

function parseTime(value) {
	const t = Date.parse(String(value ?? ''));
	return Number.isFinite(t) ? t : null;
}

/**
 * id の無い記録のうち、このバンドルに当ててよいもの（同じ版で、バンドルの取得の時刻が記録の取得の開始より後。最新のもの）。
 * 進み具合のイベントを一度も受けずに読み直された取得だけがここに来る。同じ版で記録の無いバンドルが 2 つ以上あると
 * 区別しきれないが、取得は 1 本ずつで、記録の無いバンドルは片付けで消える（variant が分からないものは残さない）ので、まず起きない。
 * 当て違えても、足りない variant は開くときの isVariantAvailable で見つかり、その variant を足した版を取り直す
 */
function pendingRecordFor(bundle, records) {
	const downloadedAt = parseTime(bundle.downloaded);
	for (let i = records.length - 1; i >= 0; i--) {
		const r = records[i];
		if (r.version !== bundle.version || r.id != null) continue;
		if (downloadedAt != null && downloadedAt < r.at - RECORD_MATCH_SLACK_MS) continue;
		return r;
	}
	return null;
}

/**
 * バンドルの中身の variant（取得の記録から引く）。id の記録が無ければ、同じ版の id の無い記録
 * （取得の途中で画面が読み直され、id を書けなかったもの。pendingRecordFor）を使う。分からなければ null
 */
export function variantsOfBundle(bundle, records) {
	const byId = records.find((r) => r.id === bundle.id);
	if (byId != null) return byId.variants;
	return pendingRecordFor(bundle, records)?.variants ?? null;
}

/** バンドルに含まれる言語の一覧（記録から引く）。null は全言語入り（旧版・言語分割なし）を表す */
export function langsOfBundle(bundle, records) {
	const byId = records.find((r) => r.id === bundle.id);
	if (byId != null) return Array.isArray(byId.langs) ? byId.langs : null;
	const pending = pendingRecordFor(bundle, records);
	return Array.isArray(pending?.langs) ? pending.langs : null;
}

/** 記録の最後の便り（seen が無い古い形・手で作った記録は at） */
function seenOf(record) {
	return Number.isFinite(record.seen) ? record.seen : record.at;
}

/** 取得中（最後の便りから DOWNLOAD_STALE_MS 以内）の記録があるバンドルか */
function isLiveDownload(bundle, records, now) {
	const rec = records.find((r) => r.id === bundle.id) ?? pendingRecordFor(bundle, records);
	return rec != null && now - seenOf(rec) <= DOWNLOAD_STALE_MS;
}

const READY_STATUSES = new Set(['pending', 'success']);

/**
 * 取得済み（未適用）のバンドルのうち、version と同じ版で、needed の variant をすべて含むものを選ぶ。
 * 中身の variant が記録から分からないバンドルは選ばない（足りない variant で開くと、その variant の端末が近い版に落ちる）
 * @param {{ id: string, version: string, status?: string }[]} bundles プラグインの list() の結果
 * @param {{ version: string, needed: string[], currentId: string | null, records: object[], now: number }} options
 * @returns {{ adopt: object | null, waiting: boolean }} waiting は、同じ版をまだ取得中（DOWNLOAD_STALE_MS 以内）のとき true
 */
export function pickAdoptableBundle(bundles, { version, needed, neededLangs = [], currentId, records, now }) {
	let waiting = false;
	const candidates = [];
	for (const b of bundles ?? []) {
		if (b == null || b.id === 'builtin' || b.id === currentId || b.version !== version) continue;
		if (b.status === 'downloading') {
			if (isLiveDownload(b, records, now)) waiting = true;
			continue;
		}
		if (b.status != null && !READY_STATUSES.has(b.status)) continue;
		const variants = variantsOfBundle(b, records);
		if (variants == null) continue;
		if (!needed.every((v) => variants.includes(v))) continue;
		const langs = langsOfBundle(b, records);
		if (langs != null && neededLangs.length > 0 && !neededLangs.every((l) => langs.includes(l))) continue;
		candidates.push(b);
	}
	// 新しく取得したものを優先する
	candidates.sort((a, b) => String(b.downloaded ?? '').localeCompare(String(a.downloaded ?? '')));
	return { adopt: candidates[0] ?? null, waiting: waiting && candidates.length === 0 };
}

/**
 * 取得中（status downloading）のまま止まったとみなす長さ。取得を始めて（バンドルの downloaded・記録の at）からこれより経ち、
 * 記録の便りも DOWNLOAD_STALE_MS 以上途絶えた downloading の版だけを、片付けで消してよい「置き去りの取得」とみなす。
 * 取得中の版を消すと、Android は同じ版名の取得を全部取り消す（CapgoUpdater.deleteBundle → cancelVersionDownloadAndAwait）。
 * 進み具合は 70% から先はイベントが来ない（プラグインが 10〜70 に丸める）ので、便りの途絶えだけでは判断せず、1 日待つ
 */
export const ORPHAN_DOWNLOAD_MS = 24 * HOUR;

/** 取得を始めた時刻（バンドルの downloaded か、記録の at。分からなければ null） */
function downloadStartedAt(bundle, records) {
	const fromBundle = parseTime(bundle.downloaded);
	if (fromBundle != null) return fromBundle;
	const rec = records.find((r) => r.id === bundle.id) ?? pendingRecordFor(bundle, records);
	return rec != null && Number.isFinite(rec.at) ? rec.at : null;
}

/** 置き去りの取得（downloading のまま、便りが途絶えて 1 日以上経ったもの）か。始めた時刻が分からなければ置き去りとみなさない */
function isOrphanDownload(bundle, records, now) {
	if (bundle.status !== 'downloading') return false;
	if (isLiveDownload(bundle, records, now)) return false;
	const startedAt = downloadStartedAt(bundle, records);
	return startedAt != null && now - startedAt > ORPHAN_DOWNLOAD_MS;
}

/**
 * 取得が続いている版名の一覧。Android の delete() は同じ版名の取得をすべて取り消すので、この版名の版は片付けで消さない。
 *   - extra（JS が今取得している版名など）
 *   - status downloading の版（置き去りの取得を除く）
 *   - 取得中（最後の便りから DOWNLOAD_STALE_MS 以内）の、id の無い記録の版名（取得の途中で画面が読み直され、まだ list() に出ていない取得も含む）
 * @returns {Set<string>}
 */
export function busyDownloadVersions(bundles, { records = [], now, extra = [] }) {
	const out = new Set(extra.filter((v) => typeof v === 'string' && v !== ''));
	for (const b of bundles ?? []) {
		if (b == null || b.status !== 'downloading' || typeof b.version !== 'string') continue;
		if (!isOrphanDownload(b, records, now)) out.add(b.version);
	}
	for (const r of records) {
		if (r.id == null && now - seenOf(r) <= DOWNLOAD_STALE_MS) out.add(r.version);
	}
	return out;
}

/**
 * 片付けで消すバンドルの id。消さないもの:
 *   - busy が true（JS が取得の途中。取得の順番待ちを含む）なら、何も消さない
 *   - keepIds（同梱・今の版・ひとつ前の版・次の版・取得して切り替える途中の版）
 *   - status downloading の版（置き去りの取得〔ORPHAN_DOWNLOAD_MS〕を除く）
 *   - 取得が続いている版名（busyDownloadVersions。busyVersions を含む）と同じ版名の版。Android は版名単位で取得を取り消すため
 *   - 最後の /check の版（latestVersion）の取得済みの版で、中身の variant が記録から分かるもの。
 *     ただし今の版か次の版がすでにその版なら、拾い直す必要がないので消す
 * latestBlocked が true（最後の /check の版が、起動に失敗して除外中・打ち切り）なら、その版の取得済みの版は残さない
 * （拾い直さないので、残すと容量を使うだけ。Android は 1 版約 410MB）
 * @returns {string[]}
 */
export function bundlesToDelete(bundles, { keepIds, latestVersion, latestBlocked = false, currentVersion, nextVersion, records, now, busy = false, busyVersions = [] }) {
	if (busy) return [];
	const keep = new Set(keepIds.filter((v) => v != null));
	const busyNames = busyDownloadVersions(bundles, { records, now, extra: busyVersions });
	const adoptionNeeded = latestVersion != null && !latestBlocked && currentVersion !== latestVersion && nextVersion !== latestVersion;
	const out = [];
	for (const b of bundles ?? []) {
		if (b == null || keep.has(b.id)) continue;
		if (b.status === 'downloading' && !isOrphanDownload(b, records, now)) continue;
		if (busyNames.has(b.version)) continue;
		// 拾い直す候補（中身の variant が記録から分かるものだけ。分からないものは拾い直せないので、残すと容量を使うだけ）
		if (adoptionNeeded && b.version === latestVersion && b.status !== 'error' && variantsOfBundle(b, records) != null) continue;
		out.push(b.id);
	}
	return out;
}

/**
 * 取得済みの版を拾い直せなかったとき（next() の失敗）に、その版をすぐ消してよいか。
 * JS が取得の途中か、同じ版名の取得が続いているなら消さない（片付けに任せる。Android の delete() は同じ版名の取得を取り消す）
 */
export function canDeleteNow(bundle, { bundles, records = [], now, busy = false, busyVersions = [] }) {
	if (busy || bundle == null) return false;
	const others = (bundles ?? []).filter((b) => b != null && b.id !== bundle.id);
	return !busyDownloadVersions(others, { records: records.filter((r) => r.id !== bundle.id), now, extra: busyVersions }).has(bundle.version);
}

/**
 * 記録のうち、残すもの: 端末に残っているバンドルの記録、取得中（最後の便りから DOWNLOAD_STALE_MS 以内）の id の無い記録、
 * id の無い記録のうち同じ版のバンドルで記録の無いもの（取得の途中で読み直され、あとで取得し終えた版。拾い直しに使う）が端末にあるもの
 */
export function pruneDownloadRecords(records, bundles, now) {
	const list = (bundles ?? []).filter((b) => b != null && b.id !== 'builtin');
	const ids = new Set(list.map((b) => b.id));
	const recorded = new Set(records.filter((r) => r.id != null).map((r) => r.id));
	return records.filter((r) => {
		if (r.id != null) return ids.has(r.id);
		if (now - seenOf(r) <= DOWNLOAD_STALE_MS) return true;
		return list.some((b) => b.version === r.version && !recorded.has(b.id));
	});
}

// ---- 取得の進み具合の読み方（2026-12-10） ------------------------------------------------------------

/**
 * プラグインの取得の進み具合（updaterEvent の download の percent）を、0〜100 の線形の割合として読めるか。
 *   - iOS: 「済んだファイル数 ÷ 全ファイル数」を 10〜70 に線形に縮めて送る（CapgoUpdater.swift の calcTotalPercent）。
 *     70 で取得が済み、そのあと確認（71〜）を経て 100
 *   - Android 9.0.1: 同じ割合を 10〜70 に丸める（DownloadService.calcTotalPercent が clamp）。7 割のファイルが済むと
 *     残りの間 70 のまま。MissRirica の patch-package で線形に直したのはネイティブ 2.0.5 から
 * @param {{ platform: string | null | undefined, native: string | null | undefined }} info
 */
export function progressIsLinear({ platform, native }) {
	if (platform === 'ios') return true;
	if (platform === 'android') return compareVersionCore(native, '2.0.5') >= 0;
	return false;
}

/** major.minor.patch だけを比べる（読めなければ -1。+ 以降・- 以降は無視） */
function compareVersionCore(a, b) {
	const parse = (v) => {
		const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? ''));
		return m == null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
	};
	const x = parse(a);
	const y = parse(b);
	if (x == null || y == null) return -1;
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
	return 0;
}

/**
 * 取得の進み具合を、表示の段階にする（偽らない。2026-12-10 オーナー方針）。
 *   - linear（iOS・Android 2.0.5 以降）: 70 までは (p - 10) / 60 を本当のダウンロード率として出し、71 以上は「仕上げ」
 *   - それ以外（Android 2.0.4 まで）: 69 までは p をそのまま、70 は本当の割合が分からないので「7 割以上済み」、71 以上は「仕上げ」
 * 71 以上を「確認」ではなく「仕上げ」とするのは、manifest の取得では各ファイルの復号とハッシュの照合がダウンロード中に
 * 1 ファイルずつ済み（DownloadService / CapgoUpdater.downloadManifestFile）、そのあとは Android が 71 → 91 →（所定の場所へ移す
 * flattenAssets）→ 100、iOS は状態を pending にして 100 を送るだけだから
 * @param {{ phase?: string, percent?: number, linear?: boolean } | null | undefined} progress
 * @returns {{ stage: 'prepare' | 'download' | 'mostly' | 'finish', percent?: number }}
 */
export function downloadStageOf(progress) {
	if (progress?.phase !== 'download' || !Number.isFinite(Number(progress.percent))) return { stage: 'prepare' };
	const p = Math.round(Number(progress.percent));
	if (p > 70) return { stage: 'finish' };
	if (progress.linear === true) return { stage: 'download', percent: Math.max(0, Math.min(100, Math.round(((p - 10) / 60) * 100))) };
	if (p >= 70) return { stage: 'mostly' };
	return { stage: 'download', percent: Math.max(0, p) };
}

// ---- 失敗の分類と報告 -----------------------------------------------------------------------------

/**
 * 取得の失敗の理由を、Sentry のタグ（ota_reason）に使う短い名前にする。
 * プラグインのエラーの文言（iOS・Android）と、シェルが投げる「manifest を取得できませんでした（NNN）」を見る
 */
export function classifyOtaError(error) {
	const text = String(error?.message ?? error ?? '');
	if (/insufficient.?(disk|storage|space)|disk.?space|no space|ENOSPC|not enough (free )?(space|storage)/i.test(text)) return 'disk';
	// OOM は大文字の単語だけ（i を付けると "room"・"zoom" に当たる）
	if (/out.?of.?memory|low.?memory|memory error|OutOfMemory/i.test(text) || /\bOOM\b/.test(text)) return 'memory';
	if (/manifest を取得できませんでした（(\d+)）/.test(text)) return `manifest-${/（(\d+)）/.exec(text)[1]}`;
	if (/checksum|decrypt|signature|Decoding|public key|session key|verify/i.test(text)) return 'integrity';
	if (/timed? ?out|TimeoutError|timeout/i.test(text)) return 'timeout';
	if (/network|offline|connection|Load failed|Failed to fetch|NSURLError|UnknownHost|SocketException|unreachable/i.test(text)) return 'network';
	if (/cancel|abort/i.test(text)) return 'cancelled';
	if (/端末の情報が取れません/.test(text)) return 'device-info';
	return 'other';
}

// 端末の状態（オフライン・裏に回っている）で起きうる失敗の分類。容量・メモリ・整合性などは端末の状態によらず送る
const DEVICE_STATE_REASONS = new Set(['network', 'timeout', 'cancelled', 'other']);

/**
 * 失敗を Sentry にイベントとして送るか（パンくずにはいつも残す）。
 * 通信の失敗・時間切れ・取り消し・分類できない失敗（other）は、端末がオフラインか裏に回っているとき、
 * または取得を始めてから失敗するまでの間に一度でも裏に回ったとき（hiddenDuring）は送らない（端末の状態によるもので、直せない）。
 *   - other: Android は裏に回ったアプリの通信を止めるので、取得の途中で裏に回ると「Failed to download from: …/manifest」になる
 *     （2026-12-16、MISSRIRICA-5G の (b)。visibility が hidden のイベントが 18 件中 4 件）
 *   - hiddenDuring: 裏に回っている間は時間切れのタイマーも止まり、前面に戻った瞬間に「signal timed out」になる
 *     （MISSRIRICA-5Q。/manifest を 20:37 に出して裏に回り、20:45 に前面に戻ったときに時間切れ。送る時点では visible だった）
 */
export function shouldSendOtaFailure({ reason, online, visibilityState, hiddenDuring = false }) {
	if (!DEVICE_STATE_REASONS.has(reason)) return true;
	return !(online === false || visibilityState === 'hidden' || hiddenDuring === true);
}

/**
 * 取得する一覧（/manifest）の問い合わせの時間切れ（ミリ秒）。更新サーバーは variant と言語の組ごとに一覧を作るので、
 * ふつうの回線でも応答まで 20〜45 秒かかる（Sentry の OTA の記録の check から download start まで）。60 秒では遅い回線で
 * 切れていた（2026-12-16、MISSRIRICA-5Q。12-11・12-14 の 2 件は問い合わせから 57〜60 秒で signal timed out）ので 120 秒にする
 */
export const MANIFEST_TIMEOUT_MS = 120_000;

/**
 * 取得（download）の失敗のあと、取り直すまでの待ち時間（ミリ秒）。1 回目の取り直しまで 5 秒、2 回目まで 20 秒で、3 回目はしない
 * （2026-12-16、MISSRIRICA-5G の (a)）
 */
export const DOWNLOAD_RETRY_DELAYS_MS = Object.freeze([5_000, 20_000]);

/**
 * 取得の失敗のあと、取り直すなら待ち時間を、取り直さないなら null を返す。
 * Android で取得の後半（50% を越えたあと）に「Failed to download from: …/manifest」（分類 other）で落ちることが多い
 * （MISSRIRICA-5G、18 件。CDN の全ファイルは 200 を返す）。一時的な失敗とみなし、前面・オンラインのときだけ取り直す。
 * 容量不足・整合性・通信の失敗・時間切れ・取り消しは取り直さない（取り直しても同じか、端末の状態によるもの）
 * @param {{ reason: string, attempt: number, online?: boolean, visibilityState?: string }} state attempt はこれまでに取り直した回数
 * @returns {number | null}
 */
export function downloadRetryDelay({ reason, attempt, online, visibilityState }) {
	if (reason !== 'other') return null;
	if (online === false || visibilityState !== 'visible') return null;
	if (!Number.isInteger(attempt) || attempt < 0) return null;
	return DOWNLOAD_RETRY_DELAYS_MS[attempt] ?? null;
}

/** 同じ失敗（段階・版・理由）を送る間隔 */
export const REPORT_WINDOW_MS = 24 * HOUR;

/**
 * 同じ失敗を 24 時間に 1 回までにする。送ってよければ { ok: true, log: 更新した記録 }。
 * 記録（{ [鍵]: 送った時刻 }）は 7 日より古いものを捨て、最大 50 件
 */
export function takeReportSlot(log, key, now) {
	const entries = Object.entries(log != null && typeof log === 'object' ? log : {})
		.filter(([, at]) => Number.isFinite(at) && now - at <= 7 * DAY)
		.sort((a, b) => a[1] - b[1])
		.slice(-50);
	const kept = Object.fromEntries(entries);
	if (Number.isFinite(kept[key]) && now - kept[key] < REPORT_WINDOW_MS) return { ok: false, log: kept };
	return { ok: true, log: { ...kept, [key]: now } };
}

/**
 * 取得の進み具合のパンくずを間引く（0・25・50・75・100 を越えたときだけ残す）。
 * 越えた節目を返す（残さないなら null）
 */
export function progressMilestone(previous, percent) {
	if (!Number.isFinite(percent)) return null;
	const marks = [0, 25, 50, 75, 100];
	let reached = null;
	for (const m of marks) if (percent >= m) reached = m;
	if (reached == null || (previous != null && reached <= previous)) return null;
	return reached;
}

/**
 * エラーの文言を記録・送信に使える形にする。端末のファイルの場所（アプリのコンテナの UUID を含む）と URL のクエリを伏せ、
 * 300 文字までにする
 */
export function sanitizeOtaMessage(value) {
	let text = String(value ?? '');
	text = text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>');
	text = text.replace(/(?:file:\/\/)?\/(?:var|private|data|storage|Users|mnt|sdcard)\/[^\s"')]*/g, (m) => `<path>/${m.split('/').pop()}`);
	text = text.replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1');
	return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/** バイト数を、タグに使う大まかな区分にする（数値のタグは issue の絞り込みに向かないため） */
export function sizeBucket(bytes) {
	if (!Number.isFinite(bytes) || bytes < 0) return 'unknown';
	const mb = bytes / (1024 * 1024);
	if (mb < 10) return '<10MB';
	if (mb < 50) return '10-50MB';
	if (mb < 200) return '50-200MB';
	if (mb < 500) return '200-500MB';
	return '>=500MB';
}

// ---- 記録（パンくずの控え。ririca:otaLog） ------------------------------------------------------------

export const OTA_LOG_KEEP = 30;

/**
 * 控えに 1 件足す。パンくずはページを読み直すと消えるが、ロールバックや取得の途中の読み直しは前のページで起きるので、
 * localStorage に直近 30 件を残してイベントの extra（ota_log）に付ける
 */
export function appendOtaLog(log, entry) {
	const list = Array.isArray(log) ? log.filter((e) => e != null && typeof e === 'object') : [];
	return [...list, entry].slice(-OTA_LOG_KEEP);
}

/** 控えの 1 件を 1 行の文字列にする（Sentry の extra で読みやすいように） */
export function formatOtaLogEntry(entry) {
	const time = Number.isFinite(entry?.t) ? new Date(entry.t).toISOString() : '?';
	const data = entry?.data != null && typeof entry.data === 'object'
		? Object.entries(entry.data).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : v}`).join(' ')
		: '';
	return `${time} ${entry?.msg ?? '?'}${data === '' ? '' : ` ${data}`}`;
}

const STAGE_LABELS = {
	manifest: '取得する一覧（manifest）の取得',
	download: '取得',
	next: '切り替えの予約（next）',
	rollback: '起動',
};

/** Sentry の題名（[OTA] は送る前に shape-event.js が付ける） */
export function otaFailureTitle(stage, reason) {
	if (stage === 'rollback') return 'ライブアップデートの版を開けず、前の版に戻しました';
	return `ライブアップデートの${STAGE_LABELS[stage] ?? stage}に失敗しました（${reason}）`;
}
