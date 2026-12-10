// ライブアップデート（Plan 0017）。@capgo/capacitor-updater 9 を手動モードで使い、
// 更新サーバー（updater/。ririca-assets.json の updater.url）に自分で問い合わせる。
//
// 流れ:
//   - シェルが variant の起動を始めた時点か、Riricaメニューを出した時点で notifyAppReady()（confirmAppReady。
//     呼ばない版は約 10 秒で前の版に戻る。variant の中の起動失敗は救済画面の「同梱の版に戻す」で抜ける）
//   - 起動時と前面に戻ったときに /check（1 時間に 1 回まで）→ 新しい版があれば、台帳から「この端末が使う variant」を
//     計算して /manifest → download() → next()（アプリが裏に回ったときに切り替わる）
//   - Misskey の画面で取得し終えたら System Message で知らせ、「今すぐ再読み込み」で set()（自動ではリロードしない）
//   - 新しいサーバーで手元にない variant が要るときは、その variant を足した版を取得して set() で開き直す
//   - 古い版は delete() で消し、今の版とひとつ前の版（と次の版）だけを残す
//   - /check の応答の store（ストアで公開中の最新版）を覚えておき、端末の版より新しければ launcher.js が知らせる
//     （storeUpdate()。ストアの更新のお知らせ、2026-12-05）
// 版の情報やタイミングの記録はすべて ririca: 接頭辞の localStorage に置く（サーバー別プロファイルの対象外）

import { parseStoreInfo, storeUpdateFor } from './store-update.js';
import { verifySignedRules } from './rules-signature.js';
import { downloadPercentOf } from './updater-event.js';
import { bundlesToDelete } from './ota-cleanup.js';

const LAST_CHECK_KEY = 'ririca:otaLastCheck';
const CATALOG_KEY = 'ririca:otaCatalog'; // { version, native, catalog } … 最後の /check の結果
const ANNOUNCED_KEY = 'ririca:otaAnnounced'; // 「新しい版を用意しました」を出した版名
const APPLIED_KEY = 'ririca:otaApplied'; // 「アプリを更新しました」を出した版名
const BUNDLES_KEY = 'ririca:otaBundles'; // { current, previous } … 残す版の id
const VARIANT_USAGE_KEY = 'ririca:variantLastUsed'; // { [variant]: 最後に使った時刻(ms) }
const CHANNEL_KEY = 'ririca:otaChannel'; // 'beta' にすると beta の版も受け取る（開発・試験用）
const PENDING_RESET_KEY = 'ririca:otaPendingReset'; // 取り下げで戻す先が無いとき、裏に回ったら同梱へ戻す
const FAILED_KEY = 'ririca:otaFailed'; // 起動に失敗して前の版へ戻された版名（同じ版を取り直さない）
const STORE_KEY = 'ririca:storeLatest'; // { platform, version, url } … 最後の /check の store（無ければ消す）
const CATALOG_AT_KEY = 'ririca:otaCatalogAt'; // 最後に /check の応答を得た時刻（ms。catalog の新しさの目安。Plan 0019）
const RULES_KEY = 'ririca:otaVerifiedRules'; // { version, rules } … 署名を確かめた最新の判定の規則（Plan 0019）

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const VARIANT_GRACE_MS = 30 * 24 * 60 * 60 * 1000; // 使わなくなってから 30 日は手元に残す

const updater = () => window.Capacitor?.Plugins?.CapacitorUpdater ?? null;
const appPlugin = () => window.Capacitor?.Plugins?.App ?? null;
const isNative = () => (window.Capacitor?.getPlatform?.() ?? 'web') !== 'web' && updater() != null;

function readJson(key, fallback) {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? 'null');
		return v ?? fallback;
	} catch {
		return fallback;
	}
}
function writeJson(key, value) {
	try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 保存できなくても続ける */ }
}

let deps = null; // { assets, toast, isMisskeyScreen, loadAccounts, onStoreInfo }
let checking = null;
let checkCall = null; // 問い合わせ中の /check（同時に 2 本出さない）
// OTA の取得（download）を 1 本ずつに並べる（起動時の裏での更新と、起動を止めての variant の取得が重ならないように。Plan 0019）
let downloadQueue = Promise.resolve();
// 取得の順番待ち・取得中の数と、取得中の版名。0 でない間は片付けで何も消さない（Android の delete() は同じ版名の取得を取り消すため。2026-12-10）
let downloadsInFlight = 0;
const downloadingVersions = new Set();
// 取得して set() / next() にするまでの版の id。その間に掃除が走っても消さない
const protectedIds = new Set();
let appReadyConfirmed = false;

/** この版が動いたことをプラグインに伝える（何度呼んでもよい） */
export function confirmAppReady() {
	if (appReadyConfirmed || !isNative()) return;
	appReadyConfirmed = true;
	updater().notifyAppReady().catch((error) => {
		appReadyConfirmed = false;
		console.log(`[ota] notifyAppReady に失敗しました: ${String(error)}`);
	});
}

let bundleInfoCache = null;
let nativeInfoCache = null;

/** 今動いているバンドル。{ kind: 'builtin' | 'ota', version, id }（同一ページ内で不変なのでキャッシュする） */
export async function bundleInfo() {
	if (bundleInfoCache != null) return bundleInfoCache;
	const U = updater();
	if (!isNative() || U == null) {
		bundleInfoCache = { kind: 'builtin', version: deps?.assets?.shellVersion ?? null, id: 'builtin' };
		return bundleInfoCache;
	}
	try {
		const { bundle } = await U.current();
		const builtin = bundle == null || bundle.id === 'builtin';
		bundleInfoCache = { kind: builtin ? 'builtin' : 'ota', version: builtin ? (deps?.assets?.shellVersion ?? bundle?.version) : bundle.version, id: bundle?.id ?? 'builtin' };
		return bundleInfoCache;
	} catch {
		return { kind: 'builtin', version: deps?.assets?.shellVersion ?? null, id: 'builtin' };
	}
}

/** variant を使った記録（使わなくなった variant を 30 日後に次の版から外すため） */
export function markVariantUsed(name) {
	if (typeof name !== 'string') return;
	const usage = readJson(VARIANT_USAGE_KEY, {});
	usage[name] = Date.now();
	writeJson(VARIANT_USAGE_KEY, usage);
}

/** この端末が使う variant（台帳のアカウントの variant・30 日以内に使ったもの・既定） */
export function neededVariants(extra = []) {
	const names = new Set(extra);
	for (const entry of deps?.loadAccounts?.() ?? []) {
		if (typeof entry.frontendVariant === 'string') names.add(entry.frontendVariant);
	}
	const usage = readJson(VARIANT_USAGE_KEY, {});
	const now = Date.now();
	let pruned = false;
	for (const [name, at] of Object.entries(usage)) {
		if (now - Number(at) <= VARIANT_GRACE_MS) names.add(name);
		else {
			delete usage[name];
			pruned = true;
		}
	}
	if (pruned) writeJson(VARIANT_USAGE_KEY, usage);
	const catalogDefault = readJson(CATALOG_KEY, null)?.catalog?.default;
	if (catalogDefault != null) names.add(catalogDefault);
	if (deps?.assets?.default != null) names.add(deps.assets.default);
	return [...names].sort();
}

const availability = new Map();
/** variant のファイルがこのバンドルにあるか（まず HEAD で本文転送を避け、非 OK・例外時は必ず GET で確かめ直す） */
export async function isVariantAvailable(name) {
	if (availability.has(name)) return availability.get(name);
	let ok = false;
	try {
		const res = await fetch(`/vite/${name}/loader/boot.js`, { method: 'HEAD', cache: 'no-store' });
		if (res.ok) ok = true;
	} catch { /* HEAD 非対応のスキームハンドラ等は下の GET で確かめ直す */ }
	if (!ok) {
		try {
			const fallback = await fetch(`/vite/${name}/loader/boot.js`, { cache: 'no-store' });
			ok = fallback.ok;
		} catch { ok = false; }
	}
	availability.set(name, ok);
	return ok;
}

/** このバンドルで起動できる variant の名前 */
export async function availableVariants() {
	const names = Object.keys(deps?.assets?.variants ?? {});
	const results = await Promise.all(names.map(async (n) => [n, await isVariantAvailable(n)]));
	return results.filter(([, ok]) => ok).map(([n]) => n);
}

/** 更新サーバーが知っている variant の情報（最後の /check の結果。無ければ null） */
export function serverCatalog() {
	return readJson(CATALOG_KEY, null)?.catalog ?? null;
}

/**
 * /check の catalog.signedRules の署名を確かめ、通れば保存する（Plan 0019）。確かめられなければ前に保存したものを残す
 * （署名の無い版・crypto.subtle の無い環境では、同梱の規則のまま動く）
 */
async function saveVerifiedRules(version, signed) {
	if (signed == null) return;
	const rules = await verifySignedRules(signed, deps?.assets?.rulesPublicKey);
	if (rules == null) {
		console.log('[ota] 判定の規則の署名を確かめられませんでした（手元の規則を使います）');
		return;
	}
	writeJson(RULES_KEY, { version, rules });
}

/**
 * variant の判定に使う規則。署名を確かめた最新の規則があればそれ、無ければ同梱（今の版）の規則（Plan 0019）。
 * 署名済みの規則は今の版より新しい版のものなので、ストア版を出したあとに足した fork も、その版を取る前に見分けられる
 */
export function variantRules() {
	const saved = readJson(RULES_KEY, null);
	if (Array.isArray(saved?.rules)) return saved.rules;
	return deps?.assets?.variantRules;
}

/**
 * catalog（OTA で取れる variant の一覧）と判定の規則を取り直す（取得はしない）。Riricaメニューを出したときと、ログインの判定の前に呼ぶ。
 * maxAgeMs 以内に取っていれば問い合わせない。timeoutMs を過ぎたら待つのをやめる（問い合わせ自体は続き、届けば保存される）。
 * @returns {Promise<boolean>} 取り直せたか（新しいと判断して省いたときも true）
 */
export async function refreshCatalog({ maxAgeMs = 10 * 60 * 1000, timeoutMs = 5000 } = {}) {
	if (!isNative()) return false;
	const at = Number(localStorage.getItem(CATALOG_AT_KEY) ?? '0');
	if (Date.now() - at < maxAgeMs && serverCatalog() != null) return true;
	const call = callCheck().then((result) => result != null).catch(() => false);
	let timer = null;
	const timeout = new Promise((resolve) => { timer = window.setTimeout(() => resolve(false), timeoutMs); });
	try {
		return await Promise.race([call, timeout]);
	} finally {
		if (timer != null) window.clearTimeout(timer);
	}
}

/** OTA の取得を 1 本ずつ行う。前の取得が終わる（成否は問わない）のを待ってから task を実行する */
function withDownloadLock(task) {
	downloadsInFlight++;
	const run = downloadQueue.then(task, task).finally(() => { downloadsInFlight--; });
	downloadQueue = run.catch(() => {});
	return run;
}

/** JS が取得の途中（順番待ちを含む）か */
function isDownloadBusy() {
	return downloadsInFlight > 0;
}

async function nativeInfo() {
	if (nativeInfoCache != null) return nativeInfoCache;
	const info = await appPlugin()?.getInfo?.();
	nativeInfoCache = { native: info?.version ?? null, build: String(info?.build ?? '') };
	return nativeInfoCache;
}

const FALLBACK_UPDATER_URL = 'https://missririca-updater.riinsworkspace.workers.dev';

function serverUrl() {
	return deps?.assets?.updater?.url ?? null;
}

/** 更新サーバーへの問い合わせ。カスタムドメインが通信失敗・5xx のときは workers.dev へ 1 回だけ新しいタイムアウトでフォールバックする */
async function fetchUpdater(path, init, timeoutMs = 15_000) {
	const base = serverUrl();
	if (base == null) throw new Error('更新サーバーの URL がありません');
	const tryFallback = base !== FALLBACK_UPDATER_URL && /^https:\/\/ririca\.riinswork\.space(?:\/|$)/.test(base);
	try {
		const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
		if (res.status < 500 || !tryFallback) return res;
	} catch (error) {
		if (!tryFallback) throw error;
	}
	return fetch(`${FALLBACK_UPDATER_URL}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

/** 端末の情報（/check と /manifest の両方に渡す。更新サーバーは同じ判定で緊急停止・審査中・channel を見る） */
async function deviceParams() {
	const { native, build } = await nativeInfo();
	if (native == null || !/^\d+$/.test(build)) return null;
	return {
		platform: window.Capacitor.getPlatform(),
		native,
		build,
		channel: localStorage.getItem(CHANNEL_KEY) === 'beta' ? 'beta' : 'production',
	};
}

function callCheck() {
	checkCall ??= callCheckOnce().finally(() => { checkCall = null; });
	return checkCall;
}

async function callCheckOnce() {
	const base = serverUrl();
	const device = await deviceParams();
	if (base == null || device == null) return null;
	const current = await bundleInfo();
	const params = new URLSearchParams({ ...device, current: current.kind === 'ota' ? current.version : '' });
	const res = await fetchUpdater(`/check?${params}`, { cache: 'no-store' }, 15_000);
	if (!res.ok) return null;
	const body = await res.json();
	if (body.version != null && body.catalog != null) {
		writeJson(CATALOG_KEY, { version: body.version, native: device.native, catalog: body.catalog });
		await saveVerifiedRules(body.version, body.catalog.signedRules);
	}
	try { localStorage.setItem(CATALOG_AT_KEY, String(Date.now())); } catch { /* 記録できなくても続ける */ }
	// ストアの最新版（設定が外されたら消す）。知らせるかどうかは launcher.js が storeUpdate() で決める
	const store = parseStoreInfo(body.store, device.platform);
	if (store != null) writeJson(STORE_KEY, { platform: device.platform, ...store });
	else localStorage.removeItem(STORE_KEY);
	try { deps?.onStoreInfo?.(); } catch { /* お知らせを出せなくても更新の確認は続ける */ }
	return { ...body, current };
}

/**
 * ストアにこの端末のネイティブの版より新しい版があれば { version, url, native }、無ければ null。
 * 最後の /check の結果を使う（/check は 1 時間に 1 回までなので、その間は覚えた値で判断する）
 */
export async function storeUpdate() {
	if (!isNative()) return null;
	const saved = readJson(STORE_KEY, null);
	const platform = window.Capacitor.getPlatform();
	if (saved == null || saved.platform !== platform) return null;
	const store = parseStoreInfo(saved, platform);
	const { native } = await nativeInfo().catch(() => ({ native: null }));
	const update = storeUpdateFor(native, store);
	return update == null ? null : { ...update, native };
}

/** 版を取得する（シェル＋variants）。成功したら BundleInfo を返す */
/**
 * 版を取得する（/manifest → download()）。取得は 1 本ずつ（withDownloadLock）。
 * onProgress には { phase: 'prepare' } → { phase: 'download', percent } を渡す（取得中の表示用。Plan 0019）
 */
function downloadRelease(version, variants, onProgress) {
	onProgress?.({ phase: 'prepare' });
	return withDownloadLock(() => downloadReleaseNow(version, variants, onProgress));
}

async function downloadReleaseNow(version, variants, onProgress) {
	const U = updater();
	const base = serverUrl();
	const device = await deviceParams();
	if (device == null) throw new Error('端末の情報が取れません');
	const res = await fetchUpdater('/manifest', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...device, version, variants }),
	}, 60_000);
	if (!res.ok) throw new Error(`manifest を取得できませんでした（${res.status}）`);
	const manifest = await res.json();
	let listener = null;
	if (onProgress != null) {
		// プラグイン 9.x はすべてのイベントを 'updaterEvent'（{ type, data }）1 本で送る（'download' などの個別の名前は 9.0.0 で廃止。iOS・Android とも）。
		// addListener の戻り値は Promise と PluginListenerHandle を兼ねるが .catch を持たない版があるので await で受ける
		try {
			listener = await U.addListener('updaterEvent', (event) => {
				const percent = downloadPercentOf(event);
				if (percent != null) onProgress({ phase: 'download', percent });
			});
		} catch {
			listener = null;
		}
	}
	downloadingVersions.add(manifest.version);
	try {
		const bundle = await U.download({
			// manifest のときは url は使われないが必須
			url: `${base}/manifest`,
			version: manifest.version,
			manifest: manifest.manifest,
			sessionKey: manifest.session_key || undefined,
		});
		return { bundle, variants: manifest.variants };
	} finally {
		downloadingVersions.delete(manifest.version);
		await listener?.remove?.();
	}
}

/**
 * 今の版とひとつ前の版（と次の版）以外を消す。取得の途中（JS の取得・取得中の版・それと同じ版名の版）は消さない（判定は ota-cleanup.js）。
 * Android の delete() は同じ版名の取得をすべて取り消すので、足りない variant を足して同じ版名で取り直している間に
 * 古い版や取得中の版を消すと、その取得が落ちていた（2026-12-10、MISSRIRICA-5G）
 */
async function cleanupBundles() {
	const U = updater();
	if (isDownloadBusy()) {
		console.log('[ota] 取得の途中なので、古い版の片付けを見送ります');
		return;
	}
	try {
		const current = await bundleInfo();
		const kept = readJson(BUNDLES_KEY, { current: null, previous: null });
		if (kept.current !== current.id) {
			kept.previous = kept.current;
			kept.current = current.id;
			writeJson(BUNDLES_KEY, kept);
		}
		let next;
		try {
			next = await U.getNextBundle();
		} catch {
			return; // 次の版が分からないときは消さない（取得直後の版を消しかねないため）
		}
		const { bundles } = await U.list();
		const remove = new Set(bundlesToDelete(bundles, {
			keepIds: ['builtin', current.id, kept.previous, next?.id, ...protectedIds],
			now: Date.now(),
			// list() を待つ間に取得が始まっていたら何も消さない
			busy: isDownloadBusy(),
			busyVersions: [...downloadingVersions],
		}));
		for (const b of bundles ?? []) {
			// 消している途中で取得が始まったら、残りは消さない
			if (!remove.has(b.id) || isDownloadBusy()) continue;
			try {
				await U.delete({ id: b.id });
				console.log(`[ota] 古い版を消しました: ${b.version} (${b.id})`);
			} catch (error) {
				console.log(`[ota] 古い版を消せませんでした: ${b.version} (${b.id}) ${String(error?.message ?? error)}`);
			}
		}
	} catch (error) {
		console.log(`[ota] 片付けに失敗しました: ${String(error?.message ?? error)}`);
	}
}

/**
 * 更新を確かめて、新しい版があれば取得して next() にする。force なら 1 時間の間隔を無視する。
 * 同梱の版で動いているときも間隔を無視する（2026-12-05）。アプリ本体が更新される（TestFlight・ストア）と、
 * プラグインは取得済みの版を消して同梱の版に戻す（resetWhenUpdate の既定）。間隔を守ると、そのあと最大 1 時間
 * 同梱の古い variant のまま動き、サーバーの版と合わない画面に戻ったように見えていた
 * @returns {Promise<'none' | 'downloaded' | 'error' | 'skipped'>}
 */
export function checkForUpdate({ force = false } = {}) {
	if (!isNative()) return Promise.resolve('skipped');
	if (checking != null) return checking;
	const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? '0');
	const withinInterval = !force && Date.now() - last < CHECK_INTERVAL_MS;
	checking = (async () => {
		try {
			if (withinInterval && (await bundleInfo()).kind === 'ota') return 'skipped';
			const result = await callCheck();
			if (result == null) return 'error';
			// 応答を得られたときだけ記録する（通信できなかったら次の機会にすぐ確かめ直す）
			localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
			const U = updater();
			if (result.version == null) {
				// 今の版が取り下げられ、戻す先の版も無い → 裏に回ったときに同梱の版へ戻す
				if (result.currentWithdrawn && result.current.kind === 'ota') localStorage.setItem(PENDING_RESET_KEY, '1');
				return 'none';
			}
			// 起動に失敗して戻された版は取り直さない（取り下げか次の版を待つ）
			if (readJson(FAILED_KEY, []).includes(result.version)) return 'none';
			const variants = neededVariants();
			if (result.version === result.current.version) {
				// 同じ版でも、使う variant が手元に揃っていなければ取り直す
				const checkTargets = variants.filter((v) => result.catalog?.variants?.[v] != null);
				const avail = await Promise.all(checkTargets.map((v) => isVariantAvailable(v)));
				if (avail.every(Boolean)) return 'none';
			}
			const next = await U.getNextBundle().catch(() => null);
			if (next?.version === result.version && next.id !== result.current.id) return 'none'; // 取得済みで切り替え待ち
			const { bundle } = await downloadRelease(result.version, variants);
			protectedIds.add(bundle.id);
			await U.next({ id: bundle.id });
			console.log(`[ota] ${bundle.version} を取得しました（次に裏に回ったときに切り替わります）`);
			announce(bundle);
			cleanupBundles();
			return 'downloaded';
		} catch (error) {
			console.log(`[ota] 更新の確認に失敗しました: ${String(error?.message ?? error)}`);
			return 'error';
		} finally {
			checking = null;
		}
	})();
	return checking;
}

/** Misskey の画面で取得し終えたら一度だけ知らせる */
function announce(bundle) {
	if (deps?.isMisskeyScreen?.() !== true) return;
	if (localStorage.getItem(ANNOUNCED_KEY) === bundle.version) return;
	localStorage.setItem(ANNOUNCED_KEY, bundle.version);
	deps.toast('新しい版を用意しました。再読み込みすると反映されます', {
		actionLabel: '今すぐ再読み込み',
		duration: 20_000,
		onAction: () => {
			updater()?.set({ id: bundle.id }).catch((error) => deps.toast(`切り替えられませんでした: ${String(error?.message ?? error)}`));
		},
	});
}

/**
 * 手元にない variant を、その variant を足した版を取得して開き直す（新しいサーバーの追加など）。
 * 取得できれば set() で読み直すので戻らない。取得できなければ false。
 * onProgress には { phase: 'prepare' | 'download' | 'open', percent? } を渡す（取得中の表示。Plan 0019）
 */
export async function fetchMissingVariant(name, onProgress) {
	if (!isNative()) return false;
	try {
		onProgress?.({ phase: 'prepare' });
		// 保存済みのカタログの版は使わず、今の /check の結果に従う（緊急停止中・審査中のビルド・取り下げなら取得しない）
		const result = await callCheck();
		if (result?.version == null || result.catalog?.variants?.[name] == null) return false;
		localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
		const { bundle, variants } = await downloadRelease(result.version, neededVariants([name]), onProgress);
		if (!variants.includes(name)) return false;
		protectedIds.add(bundle.id);
		localStorage.setItem(ANNOUNCED_KEY, bundle.version);
		onProgress?.({ phase: 'open' });
		await updater().set({ id: bundle.id });
		return true;
	} catch (error) {
		console.log(`[ota] ${name} を取得できませんでした: ${String(error?.message ?? error)}`);
		return false;
	}
}

/** 同梱の版に戻す（3 本指の診断から。すぐ読み直す） */
export async function resetToBuiltin() {
	await updater()?.reset({ toLastSuccessful: false });
}

function whenVisible(fn) {
	if (document.visibilityState === 'visible') {
		fn();
		return;
	}
	const onChange = () => {
		if (document.visibilityState !== 'visible') return;
		document.removeEventListener('visibilitychange', onChange);
		fn();
	};
	document.addEventListener('visibilitychange', onChange);
}

/**
 * 起動時に一度だけ呼ぶ。
 * @param {{ assets: object, toast: (body: string, options?: object) => void, isMisskeyScreen: () => boolean, loadAccounts: () => object[] }} options
 */
export async function startLiveUpdate(options) {
	deps = options;
	if (!isNative()) return;
	const U = updater();
	// notifyAppReady は起動の入口まで進んでから呼ぶ（confirmAppReady。launcher.js が呼ぶ）
	// 前の起動で新しい版が notifyAppReady() を呼べずに戻された（プラグインが約 10 秒で最後に成功した版へ戻す）
	try {
		const failed = await U.getFailedUpdate();
		if (failed?.bundle?.version != null) {
			const list = readJson(FAILED_KEY, []);
			if (!list.includes(failed.bundle.version)) writeJson(FAILED_KEY, [...list, failed.bundle.version].slice(-10));
			whenVisible(() => window.setTimeout(() => deps.toast(`更新（${failed.bundle.version}）をうまく開けなかったため、前の版に戻しました`), 1200));
		}
	} catch { /* 記録が取れなくても続ける */ }
	const current = await bundleInfo();
	if (current.kind === 'ota') {
		if (localStorage.getItem(APPLIED_KEY) !== current.version) {
			localStorage.setItem(APPLIED_KEY, current.version);
			// next() の版はアプリが裏に回ったときに読み直されるので、この起動は画面に出ていないことが多い。
			// 前面に出てから知らせる
			whenVisible(() => window.setTimeout(() => deps.toast(`アプリを更新しました（${current.version}）`, { version: current.version }), 1200));
		}
	} else {
		localStorage.removeItem(APPLIED_KEY);
	}
	cleanupBundles();
	window.setTimeout(() => checkForUpdate(), 3000);
	appPlugin()?.addListener?.('appStateChange', ({ isActive }) => {
		if (isActive) {
			checkForUpdate();
		} else if (localStorage.getItem(PENDING_RESET_KEY) === '1') {
			localStorage.removeItem(PENDING_RESET_KEY);
			resetToBuiltin().catch(() => {});
		}
	});
}
