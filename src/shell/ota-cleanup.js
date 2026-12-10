// ライブアップデートの片付け（live-update.js の cleanupBundles）で消してよい版の判定。プラグインにも画面にも依存しない。
// node --test で確かめる（test/shell/ota-cleanup.test.mjs）。
//
// 2026-12-10: Android のプラグイン（@capgo/capacitor-updater 9.0.1）の delete() は、同じ版名の取得をすべて取り消す
// （CapgoUpdater.deleteBundle → DownloadWorkerManager.cancelVersionDownloadAndAwait）。足りない variant を足すときは
// 同じ版名で取り直すので、取得の途中に片付けが同じ版名の古い版や取得中の版を消すと、進行中の取得が落ちていた（MISSRIRICA-5G）。

const HOUR = 60 * 60 * 1000;

/**
 * 取得中（status downloading）のまま止まったとみなす長さ。取得を始めて（バンドルの downloaded）からこれより経った
 * downloading の版だけを、片付けで消してよい「置き去りの取得」とみなす（アプリを強制終了されて残ったものなど）。
 * 取得の開始の時刻が分からない downloading の版は消さない
 */
export const ORPHAN_DOWNLOAD_MS = 24 * HOUR;

function parseTime(value) {
	const t = Date.parse(String(value ?? ''));
	return Number.isFinite(t) ? t : null;
}

/** 置き去りの取得（downloading のまま 1 日以上経ったもの）か */
export function isOrphanDownload(bundle, now) {
	if (bundle?.status !== 'downloading') return false;
	const startedAt = parseTime(bundle.downloaded);
	return startedAt != null && now - startedAt > ORPHAN_DOWNLOAD_MS;
}

/**
 * 片付けで消すバンドルの id。消さないもの:
 *   - busy が true（JS が取得の途中。取得の順番待ちを含む）なら、何も消さない
 *   - keepIds（同梱・今の版・ひとつ前の版・次の版・取得して切り替える途中の版）
 *   - status downloading の版（置き去りの取得を除く）
 *   - 取得が続いている版名（downloading の版の版名と busyVersions）と同じ版名の版
 * @param {{ id: string, version: string, status?: string, downloaded?: string }[]} bundles プラグインの list() の結果
 * @param {{ keepIds: (string | null | undefined)[], now: number, busy?: boolean, busyVersions?: string[] }} options
 * @returns {string[]}
 */
export function bundlesToDelete(bundles, { keepIds, now, busy = false, busyVersions = [] }) {
	if (busy) return [];
	const keep = new Set(keepIds.filter((v) => v != null));
	const busyNames = new Set(busyVersions.filter((v) => typeof v === 'string' && v !== ''));
	for (const b of bundles ?? []) {
		if (b != null && b.status === 'downloading' && !isOrphanDownload(b, now)) busyNames.add(b.version);
	}
	const out = [];
	for (const b of bundles ?? []) {
		if (b == null || keep.has(b.id)) continue;
		if (b.status === 'downloading' && !isOrphanDownload(b, now)) continue;
		if (busyNames.has(b.version)) continue;
		out.push(b.id);
	}
	return out;
}
