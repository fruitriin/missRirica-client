// ライブアップデート。@capgo/capacitor-updater 9 を手動モードで使い、
// 更新サーバー（updater/。ririca-assets.json の updater.url）に自分で問い合わせる。
//
// 流れ:
//   - シェルが variant の起動を始めた時点か、Riricaメニューを出した時点で notifyAppReady()（confirmAppReady。
//     呼ばない版は約 10 秒で前の版に戻る。variant の中の起動失敗は救済画面の「同梱の版に戻す」で抜ける）
//   - 起動時と前面に戻ったときに /check（1 時間に 1 回まで）→ 新しい版があれば、台帳から「この端末が使う variant」を
//     計算して /manifest → download() → next()（アプリが裏に回ったときに切り替わる）
//   - Misskey の画面で取得し終えたら System Message で知らせ、「今すぐ再読み込み」で set()（自動ではリロードしない）
//   - 新しいサーバーで手元にない variant・言語が要るときは、近いもので開いたまま、それを足した版を裏で取得して next() にする
//     （進み具合は launcher.js が System Message に出し、「今すぐ切り替える」で set()。2026-12-10 から起動を待たせない）
//   - 古い版は delete() で消し、今の版とひとつ前の版（と次の版）だけを残す
//   - /check の応答の store（ストアで公開中の最新版）を覚えておき、端末の版より新しければ launcher.js が知らせる
//     （storeUpdate()。ストアの更新のお知らせ、2026-12-05）
//   - 取得済みで切り替えを待っていない版（取得の途中で画面が読み直された）は、/check の版と同じなら取り直さずに next() にする（2.0.4）
//   - 起動に失敗して戻された版は、期限（24 時間・3 日・7 日、4 回目で打ち切り）が過ぎたらもう一度試す（2.0.4。ota-state.js）
//   - 確認・取得・切り替え・失敗の記録を Sentry のパンくずと控え（ririca:otaLog）に残し、取得の失敗とロールバックは
//     エラー報告がオンならイベントとして送る（2.0.4。otaBreadcrumb / otaFailure は launcher.js が渡す）
// 版の情報やタイミングの記録はすべて ririca: 接頭辞の localStorage に置く（サーバー別プロファイルの対象外）

import { parseStoreInfo, storeUpdateFor } from './store-update.js';
import { decideUpdateNotice, isNewShellRevision, isShellChange, nextShellNoticeMark, parseShellNoticeMark, shellDisplayVersion } from './ota-version.js';
import { recordSystemMessage } from './system-messages.js';
import { latestVariantChangeVersion, normalizeVariantEntries, variantChangesBetween, variantUpdateMessage } from './variant-changelog.js';
import { verifySignedRules } from './rules-signature.js';
import { variantLabelsFromRules } from './variant-select.js';
import { downloadPercentOf } from './updater-event.js';
import {
	DEFAULT_BUNDLED_LANGS,
	collectNeededLangs,
	recordUsedLang,
} from './lang-delivery.js';
import {
	addDownloadRecord,
	appendOtaLog,
	bundlesToDelete,
	canDeleteNow,
	classifyOtaError,
	clearFailure,
	completeDownloadRecord,
	dropPendingRecord,
	failureState,
	formatOtaLogEntry,
	langsOfBundle,
	normalizeDownloadRecords,
	normalizeFailures,
	pickAdoptableBundle,
	progressIsLinear,
	progressMilestone,
	downloadRetryDelay,
	MANIFEST_TIMEOUT_MS,
	pruneDownloadRecords,
	recordFailure,
	sanitizeOtaMessage,
	shouldSendOtaFailure,
	sizeBucket,
	takeReportSlot,
	touchDownloadRecord,
	variantsOfBundle,
} from './ota-state.js';

const LAST_CHECK_KEY = 'ririca:otaLastCheck';
const CATALOG_KEY = 'ririca:otaCatalog'; // { version, native, catalog } … 最後の /check の結果
const ANNOUNCED_KEY = 'ririca:otaAnnounced'; // 「新しい版を用意しました」を出した版名
const APPLIED_KEY = 'ririca:otaApplied'; // 案内を済ませた版名（同梱で起動したときはストアの版。Plan 0024 から。2.0.5 までは同梱で消していた）
// 「アプリを更新しました」「新しい版を用意しました」を出した最大の n（{ native, n }。ota-version.js の parseShellNoticeMark）。
// ロールバック・取り下げ・同梱に戻ったあとで、同じ n の案内を繰り返さない（Plan 0024 レビュー L3・L4）
const SHELL_APPLIED_MARK_KEY = 'ririca:otaShellApplied';
const SHELL_ANNOUNCED_MARK_KEY = 'ririca:otaShellAnnounced';

function readMark(key) {
	return parseShellNoticeMark(localStorage.getItem(key));
}

function writeMark(key, version) {
	const next = nextShellNoticeMark(readMark(key), version);
	if (next == null) return;
	try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* 覚えられなくても続ける */ }
}
const BUNDLES_KEY = 'ririca:otaBundles'; // { current, previous } … 残す版の id
const VARIANT_USAGE_KEY = 'ririca:variantLastUsed'; // { [variant]: 最後に使った時刻(ms) }
const CHANNEL_KEY = 'ririca:otaChannel'; // 'beta' にすると beta の版も受け取る（開発・試験用）
const PENDING_RESET_KEY = 'ririca:otaPendingReset'; // 取り下げで戻す先が無いとき、裏に回ったら同梱へ戻す
const FAILED_KEY = 'ririca:otaFailed'; // 起動に失敗して前の版へ戻された版 [{ version, count, at }]（期限まで取り直さない。2.0.3 までは版名の配列）
const STORE_KEY = 'ririca:storeLatest'; // { platform, version, url } … 最後の /check の store（無ければ消す）
const CATALOG_AT_KEY = 'ririca:otaCatalogAt'; // 最後に /check の応答を得た時刻（ms。catalog の新しさの目安）
const RULES_KEY = 'ririca:otaVerifiedRules'; // { version, rules } … 署名を確かめた最新の判定の規則
const DOWNLOADS_KEY = 'ririca:otaDownloads'; // [{ version, variants, id, at }] … 取得の記録（取得済みの版の中身の variant を知るため。2.0.4）
const OTA_LOG_KEY = 'ririca:otaLog'; // 直近 30 件の OTA の記録（パンくずの控え。前のページの分も報告に付けるため。2.0.4）
const REPORTED_KEY = 'ririca:otaReported'; // { '<段階>|<版>|<分類>': 送った時刻 } … 同じ失敗を 24 時間に 1 回だけ送る（2.0.4）

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const VARIANT_GRACE_MS = 14 * 24 * 60 * 60 * 1000; // 使わなくなってから 14 日は手元に残す（2026-12-20 オーナーの決定で 30 日から短くした。Plan 0026）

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

let deps = null; // { assets, toast, isMisskeyScreen, loadAccounts, onStoreInfo, otaBreadcrumb, otaFailure }
let checking = null;
let checkCall = null; // 問い合わせ中の /check（同時に 2 本出さない）
// OTA の取得（download）を 1 本ずつに並べる（起動時の裏での更新と、起動を止めての variant の取得が重ならないように）
let downloadQueue = Promise.resolve();
// 取得の順番待ち・取得中の数と、取得中の版名。0 でない間は片付けで何も消さない（Android の delete() は同じ版名の取得を取り消すため。2026-12-10）
let downloadsInFlight = 0;
const downloadingVersions = new Set();
// 取得して set() / next() にするまでの版の id。その間に掃除が走っても消さない
const protectedIds = new Set();
let appReadyConfirmed = false;
// 最後に裏に回った時刻（visibilitychange で hidden・App の appStateChange で isActive が false）。
// 取得の失敗が、取得の途中で裏に回ったためのものかを見る（ota-state.js の shouldSendOtaFailure の hiddenDuring）
let lastHiddenAt = null;

/** この版が動いたことをプラグインに伝える（何度呼んでもよい） */
export function confirmAppReady() {
	if (appReadyConfirmed || !isNative()) return;
	appReadyConfirmed = true;
	updater().notifyAppReady().then(async () => {
		// 起動できた版は、前に戻されていても除外の一覧から外す（期限を過ぎて試し直し、今度は開けた）
		const current = await bundleInfo();
		if (current.kind !== 'ota') return;
		const list = loadFailures();
		if (list.some((f) => f.version === current.version)) {
			writeJson(FAILED_KEY, clearFailure(list, current.version));
			trail('ready (was failed)', { version: current.version });
		}
	}).catch((error) => {
		appReadyConfirmed = false;
		console.log(`[ota] notifyAppReady に失敗しました: ${String(error)}`);
	});
}

// ---- 記録と報告（2.0.4） ----------------------------------------------------------------------

/**
 * OTA の記録を残す。console・控え（ririca:otaLog）・Sentry のパンくず（エラー報告がオンのとき。launcher.js の otaBreadcrumb）。
 * data には版名・variant・割合・大きさ・分類だけを入れる（端末の識別子・URL のクエリを入れない）
 */
function trail(message, data = {}, level = 'info') {
	const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null));
	console.log(`[ota] ${message} ${JSON.stringify(clean)}`);
	writeJson(OTA_LOG_KEY, appendOtaLog(readJson(OTA_LOG_KEY, []), { t: Date.now(), msg: message, data: clean }));
	try { deps?.otaBreadcrumb?.({ message, data: clean, level }); } catch { /* 記録できなくても続ける */ }
}

/** 段階（manifest / download / next）と、報告に添える情報を付けたエラー */
function stageError(stage, error, info = {}) {
	const wrapped = error instanceof Error ? error : new Error(String(error));
	wrapped.otaStage = stage;
	wrapped.otaInfo = info;
	return wrapped;
}

/**
 * 取得の失敗・ロールバックを記録し、エラー報告がオンなら Sentry にイベントとして送る（launcher.js の otaFailure）。
 * 送るのは同じ段階・版・分類で 24 時間に 1 回まで。オフライン・裏に回っているときの通信の失敗は送らない（ota-state.js）
 * @param {'manifest' | 'download' | 'next' | 'rollback'} stage
 * @param {unknown} error 失敗の元（ロールバックでは null）
 * @param {{ version?: string, reason?: string, files?: number, bytes?: number, variants?: string[], requested?: string[], failures?: number }} info
 */
async function reportFailure(stage, error, info = {}) {
	const reason = info.reason ?? classifyOtaError(error);
	const message = error == null ? undefined : sanitizeOtaMessage(error?.message ?? error);
	const version = info.version ?? null;
	trail(`${stage} failed`, { version, reason, message, failures: info.failures }, 'error');
	const online = navigator.onLine;
	const visibilityState = document.visibilityState;
	// 取得を始めてから（info.startedAt）失敗するまでの間に裏に回ったか
	const hiddenDuring = info.hiddenAtStart === true
		|| (Number.isFinite(info.startedAt) && lastHiddenAt != null && lastHiddenAt >= info.startedAt);
	if (!shouldSendOtaFailure({ reason, online, visibilityState, hiddenDuring })) {
		trail('failure not reported', { stage, reason, why: visibilityState === 'hidden' || hiddenDuring ? 'hidden' : 'offline' });
		return;
	}
	const slot = takeReportSlot(readJson(REPORTED_KEY, {}), `${stage}|${version ?? '-'}|${reason}`, Date.now());
	writeJson(REPORTED_KEY, slot.log);
	if (!slot.ok) return;
	let bundlesOnDevice;
	try { bundlesOnDevice = (await updater()?.list())?.bundles?.length; } catch { bundlesOnDevice = undefined; }
	const current = await bundleInfo();
	const { native, build } = await nativeInfo().catch(() => ({ native: undefined, build: undefined }));
	try {
		deps?.otaFailure?.({
			stage,
			reason,
			tags: {
				ota_stage: stage,
				ota_reason: reason,
				ota_version: version ?? undefined,
				ota_from: current.kind === 'ota' ? current.version : 'builtin',
				ota_size: Number.isFinite(info.bytes) ? sizeBucket(info.bytes) : undefined,
				ota_failures: info.failures != null ? String(info.failures) : undefined,
				ota_retries: info.retries != null ? String(info.retries) : undefined,
			},
			extra: {
				message,
				files: info.files,
				bytes: info.bytes,
				variants: info.variants,
				requested: info.requested,
				bundles_on_device: bundlesOnDevice,
				native,
				build,
				online,
				visibility: visibilityState,
				hidden_during: hiddenDuring,
				ota_log: readJson(OTA_LOG_KEY, []).map(formatOtaLogEntry),
			},
		});
	} catch { /* 送れなくても続ける */ }
}

/** 起動に失敗して戻された版の一覧（期限つき。ota-state.js） */
function loadFailures() {
	const now = Date.now();
	const raw = readJson(FAILED_KEY, []);
	const list = normalizeFailures(raw, now);
	// 2.0.3 までの形（版名の配列）なら、今の時刻を付けて書き直す（読むたびに期限が延びないように）
	if (Array.isArray(raw) && raw.some((v) => typeof v === 'string')) writeJson(FAILED_KEY, list);
	return list;
}

function loadRecords() {
	return normalizeDownloadRecords(readJson(DOWNLOADS_KEY, []), Date.now());
}
function updateRecords(fn) {
	writeJson(DOWNLOADS_KEY, fn(loadRecords()));
}

let bundleInfoCache = null;
let nativeInfoCache = null;

/** テスト用: bundleInfo・nativeInfo のキャッシュを捨てる（アプリでは版が変わるとページごと読み直されるので不要） */
export function resetInfoCachesForTest() {
	bundleInfoCache = null;
	nativeInfoCache = null;
}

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

/** variant を使った記録（使わなくなった variant を 14 日後に次の版から外すため） */
export function markVariantUsed(name) {
	if (typeof name !== 'string') return;
	const usage = readJson(VARIANT_USAGE_KEY, {});
	usage[name] = Date.now();
	writeJson(VARIANT_USAGE_KEY, usage);
}

/** この端末が使う variant（台帳のアカウントの variant・14 日以内に使ったもの・既定） */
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

/** この端末が実際に使っている variant（台帳のアカウントと 14 日以内に使ったもの。既定は数えない）。フォーク・バージョンの更新の控えに使う */
function usedVariants() {
	const names = new Set();
	for (const entry of deps?.loadAccounts?.() ?? []) {
		if (typeof entry.frontendVariant === 'string') names.add(entry.frontendVariant);
	}
	const now = Date.now();
	for (const [name, at] of Object.entries(readJson(VARIANT_USAGE_KEY, {}))) {
		if (now - Number(at) <= VARIANT_GRACE_MS) names.add(name);
	}
	return [...names].sort();
}

/** 同梱・配信対象として知られている言語の一覧（ririca-assets.json から集め、無ければ既定の 3 言語） */
function knownSupportedLangs() {
	const set = new Set();
	for (const v of Object.values(deps?.assets?.variants ?? {})) {
		if (Array.isArray(v?.langs)) {
			for (const l of v.langs) if (typeof l === 'string' && l !== '') set.add(l);
		}
	}
	return set.size > 0 ? [...set].sort() : DEFAULT_BUNDLED_LANGS;
}

/** 言語を使った記録（ririca:usedLangs。他 variant 取得時の事前取得にも使う） */
export function markLangUsed(lang) {
	return recordUsedLang(localStorage, lang, knownSupportedLangs(), Date.now());
}

/** この端末が使う言語（現在の言語・他サーバー／他 variant のプロファイルの言語・30 日以内の使用履歴） */
export function neededLangs(extra = []) {
	return collectNeededLangs({
		storage: localStorage,
		navigatorLang: typeof navigator !== 'undefined' ? navigator.language : '',
		supportedLangs: knownSupportedLangs(),
		extra,
		now: Date.now(),
	});
}

async function probeLocalAsset(url) {
	try {
		const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
		if (res.ok) return true;
	} catch { /* HEAD 非対応環境（一部 WebView スキームハンドラ等）は GET で確かめ直す */ }
	try {
		const res = await fetch(url, { cache: 'no-store' });
		return res.ok;
	} catch {
		return false;
	}
}

const availability = new Map();
/** variant のファイルがこのバンドルにあるか（まず HEAD で本文転送を避け、非 OK・例外時は必ず GET で確かめ直す） */
export async function isVariantAvailable(name) {
	if (availability.has(name)) return availability.get(name);
	const ok = await probeLocalAsset(`/vite/${name}/loader/boot.js`);
	availability.set(name, ok);
	return ok;
}

const langAvailability = new Map();
/** variant の指定言語がこのバンドルにあるか（locale-inlined の entry と square 型の locale.json の両方を確かめる） */
export async function isVariantLangAvailable(name, lang, variant = deps?.assets?.variants?.[name]) {
	if (typeof name !== 'string' || typeof lang !== 'string' || lang === '') return false;
	const key = `${name}/${lang}`;
	if (langAvailability.has(key)) return langAvailability.get(key);
	let ok = false;
	if (typeof variant?.clientEntry === 'string' && variant.clientEntry.includes('scripts/')) {
		ok = await probeLocalAsset(`/vite/${name}/${variant.clientEntry.replace('scripts', lang)}`);
	}
	if (!ok) {
		ok = await probeLocalAsset(`/vite/${name}/${lang}/locale.json`);
	}
	langAvailability.set(key, ok);
	return ok;
}

/** このバンドルで指定 variant が実際に持っている言語の一覧（オフライン時のフォールバック用） */
export async function availableVariantLangs(name, variant = deps?.assets?.variants?.[name]) {
	const candidates = Array.isArray(variant?.langs) && variant.langs.length > 0 ? variant.langs : knownSupportedLangs();
	const results = await Promise.all(candidates.map(async (l) => [l, await isVariantLangAvailable(name, l, variant)]));
	return results.filter(([, ok]) => ok).map(([l]) => l);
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
 * /check の catalog.signedRules の署名を確かめ、通れば保存する。確かめられなければ前に保存したものを残す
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
 * variant の判定に使う規則。署名を確かめた最新の規則があればそれ、無ければ同梱（今の版）の規則。
 * 署名済みの規則は今の版より新しい版のものなので、ストア版を出したあとに足した fork も、その版を取る前に見分けられる
 */
export function variantRules() {
	const saved = readJson(RULES_KEY, null);
	if (Array.isArray(saved?.rules)) return saved.rules;
	return deps?.assets?.variantRules;
}

/**
 * variant → 利用者に見せるサーバーの名前の表（「misskey.io 用のフォーク」の misskey.io。元は script/variant-rules.json の labels）。
 * 同梱（今の版）の規則の名前の行に、署名を確かめた最新の規則の名前の行を重ねる
 * （名前の行を持たない古い版の署名付きの規則が届いても、同梱の表が残る）
 */
export function variantServerLabels() {
	const saved = readJson(RULES_KEY, null);
	return variantLabelsFromRules(deps?.assets?.variantRules, Array.isArray(saved?.rules) ? saved.rules : null);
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
 * onProgress には { phase: 'prepare' } → { phase: 'download', percent, linear } を渡す（取得中の表示用）。
 * manifest を受け取った時点で { phase: 'download', percent: 0, bytes, files, linear } を 1 回渡す。
 * linear は percent を線形の割合として読めるか（ota-state.js の progressIsLinear・downloadStageOf）
 */
function downloadRelease(version, variants, langs, onProgress) {
	onProgress?.({ phase: 'prepare' });
	return withDownloadLock(() => downloadReleaseNow(version, variants, langs, onProgress));
}

async function downloadReleaseNow(version, variants, langs, onProgress) {
	// 取得の始まり（失敗の報告で、途中で裏に回ったかを見るため。reportFailure の hiddenDuring）
	const startedAt = Date.now();
	// 裏で始めた取得（裏に回った時刻が startedAt より前）も「途中で裏にいた」に数える
	const hiddenAtStart = document.visibilityState === 'hidden';
	const U = updater();
	const base = serverUrl();
	const device = await deviceParams();
	if (device == null) throw stageError('manifest', new Error('端末の情報が取れません'), { version, requested: variants, startedAt, hiddenAtStart });
	const requestedLangs = Array.isArray(langs) && langs.length > 0 ? langs : null;
	let manifest;
	try {
		const res = await fetchUpdater('/manifest', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				...device,
				version,
				variants,
				...(requestedLangs != null ? { langs: requestedLangs } : {}),
			}),
		}, MANIFEST_TIMEOUT_MS);
		if (!res.ok) throw new Error(`manifest を取得できませんでした（${res.status}）`);
		manifest = await res.json();
	} catch (error) {
		throw stageError('manifest', error, { version, requested: variants, startedAt, hiddenAtStart });
	}
	const got = Array.isArray(manifest.variants) ? manifest.variants : variants;
	const gotLangs = Array.isArray(manifest.langs) ? manifest.langs : null;
	const info = { version: manifest.version, variants: got, langs: gotLangs, requested: variants, files: manifest.files, bytes: manifest.bytes, startedAt, hiddenAtStart };
	trail('download start', { version: manifest.version, variants: got, langs: gotLangs ?? 'all', files: manifest.files, bytes: manifest.bytes });
	const { native } = await nativeInfo().catch(() => ({ native: null }));
	const linear = progressIsLinear({ platform: device.platform, native });
	onProgress?.({ phase: 'download', percent: 0, bytes: manifest.bytes, files: manifest.files, linear });
	// 取得の記録（中身の variant・言語）。取得の途中で画面が読み直されても、取得済みの版を拾い直せるように先に書く
	updateRecords((records) => addDownloadRecord(records, { version: manifest.version, variants: got, langs: gotLangs }, Date.now()));
	let listener = null;
	let milestone = null;
	// プラグイン 9.x はすべてのイベントを 'updaterEvent'（{ type, data }）1 本で送る（'download' などの個別の名前は 9.0.0 で廃止。iOS・Android とも）。
	// addListener の戻り値は Promise と PluginListenerHandle を兼ねるが .catch を持たない版があるので await で受ける
	try {
		listener = await U.addListener('updaterEvent', (event) => {
			const percent = downloadPercentOf(event);
			if (percent == null) return;
			onProgress?.({ phase: 'download', percent, linear });
			// パンくずは 25% ごとに間引く
			const reached = progressMilestone(milestone, percent);
			if (reached != null) {
				milestone = reached;
				trail('download progress', { version: manifest.version, percent: reached });
			}
		});
	} catch {
		listener = null;
	}
	downloadingVersions.add(manifest.version);
	let retries = 0;
	try {
		let bundle;
		// 分類できない失敗（Android で取得の後半に「Failed to download from: …/manifest」。MISSRIRICA-5G の (a)）は、前面・オンラインなら
		// 間をおいて取り直す（ota-state.js の downloadRetryDelay）。プラグインは取得済みのファイルを手元の cache から写すので、残りだけを取る。
		// 待っている間も取得中のまま（downloadingVersions・withDownloadLock の中）なので、片付けは何も消さない
		for (;;) {
			try {
				bundle = await U.download({
					// manifest のときは url は使われないが必須
					url: `${base}/manifest`,
					version: manifest.version,
					manifest: manifest.manifest,
					sessionKey: manifest.session_key || undefined,
				});
				break;
			} catch (error) {
				const delay = downloadRetryDelay({
					reason: classifyOtaError(error), attempt: retries, online: navigator.onLine, visibilityState: document.visibilityState,
				});
				if (delay == null) throw error;
				retries += 1;
				trail('download retry', { version: manifest.version, retry: retries, delay, message: sanitizeOtaMessage(error?.message ?? error) });
				// 取り直すまでの間は「準備」の表示に戻す（進み具合が止まって見えないように）
				onProgress?.({ phase: 'prepare' });
				await new Promise((resolve) => window.setTimeout(resolve, delay));
				// 待つ間に裏に回った・オフラインになったら取り直さない（裏では通信が止められる）
				if (document.visibilityState !== 'visible' || navigator.onLine === false) throw error;
			}
		}
		updateRecords((records) => completeDownloadRecord(records, manifest.version, bundle.id));
		trail('download done', { version: bundle.version, status: bundle.status });
		return { bundle, variants: got, langs: gotLangs, info };
	} catch (error) {
		updateRecords((records) => dropPendingRecord(records, manifest.version));
		throw stageError('download', error, { ...info, retries });
	} finally {
		downloadingVersions.delete(manifest.version);
		await listener?.remove?.();
	}
}

/** 取得した版を next() にする（アプリが裏に回ったときに切り替わる） */
async function setNext(bundle, how) {
	try {
		await updater().next({ id: bundle.id });
	} catch (error) {
		throw stageError('next', error, { version: bundle.version });
	}
	trail('next', { version: bundle.version, how });
}

/**
 * 取得済み（未適用）の版のうち、version と同じで needed の variant を含むものがあれば next() にする（2.0.4）。
 * 取得の途中で画面が読み直されると、プラグインは取得を終えても JS の側で next() が呼ばれず、その版が使われないまま残る
 * （2026-12-05 の調査。以前はそのあと片付けで消され、毎回取り直していた）。
 * @returns {Promise<object | 'waiting' | null>} next() にした版。同じ版をまだ取得中なら 'waiting'。無ければ null
 */
async function adoptDownloaded(version, needed, langs, currentId) {
	let bundles;
	try {
		({ bundles } = await updater().list());
	} catch {
		return null;
	}
	const records = loadRecords();
	const { adopt, waiting } = pickAdoptableBundle(bundles, { version, needed, neededLangs: langs, currentId, records, now: Date.now() });
	if (waiting) {
		trail('download in progress', { version });
		return 'waiting';
	}
	if (adopt == null) return null;
	protectedIds.add(adopt.id);
	try {
		await setNext(adopt, 'adopt');
	} catch (error) {
		// 拾い直せなかった版は消して、ふつうの取得に進む（残すと確認のたびに同じ版の拾い直しで失敗し続ける）
		protectedIds.delete(adopt.id);
		reportFailure('next', error, { version }).catch(() => {});
		// 取得の途中や、同じ版名の取得が続いているときは消さない（Android の delete() は同じ版名の取得を取り消す。片付けに任せる）
		if (canDeleteNow(adopt, { bundles, records, now: Date.now(), busy: isDownloadBusy(), busyVersions: [...downloadingVersions] })) {
			try { await updater().delete({ id: adopt.id }); } catch { /* 消せなければ片付けに任せる */ }
		} else {
			trail('keep broken bundle while downloading', { version });
		}
		updateRecords((list) => list.filter((r) => r.id !== adopt.id && !(r.id == null && r.version === version)));
		return null;
	}
	updateRecords((list) => completeDownloadRecord(list, version, adopt.id));
	return adopt;
}

/**
 * 拾い直せる取得済みの版があるか（最後の /check の版で、今の版でも次の版でもないもの）。
 * あれば 1 時間の確認の間隔を待たずに /check する（拾い直すのは /check が今もその版を返すときだけ）
 */
async function hasAdoptionCandidate() {
	const saved = readJson(CATALOG_KEY, null);
	const latest = saved?.version;
	if (latest == null) return false;
	// 除外中・打ち切りの版は拾い直さない（間隔を無視して確かめる理由にならない）
	if (failureState(loadFailures(), latest, Date.now()).blocked) return false;
	try {
		const current = await bundleInfo();
		if (current.version === latest) return false;
		const next = await updater().getNextBundle().catch(() => null);
		if (next?.version === latest) return false;
		const { bundles } = await updater().list();
		// 拾い直しと同じ条件（中身の variant・言語が分かり、使う分を含む）で見る。採用されない候補で毎回確かめ直さないため
		const needed = neededVariants().filter((v) => saved.catalog?.variants?.[v] != null);
		const langs = neededLangs();
		const { adopt } = pickAdoptableBundle(bundles, { version: latest, needed, neededLangs: langs, currentId: current.id, records: loadRecords(), now: Date.now() });
		return adopt != null;
	} catch {
		return false;
	}
}

/**
 * 今の版とひとつ前の版（と次の版）以外を消す。最後の /check の版の取得済みの版は、拾い直す候補として残す
 * （今の版か次の版がすでにその版なら消す。判定は ota-state.js の bundlesToDelete）。
 * 取得の途中（JS の取得・取得中の版・同じ版名の版）は消さない。Android の delete() は同じ版名の取得をすべて取り消すので、
 * 言語や variant を足して同じ版名で取り直している間に古い版を消すと、その取得が落ちていた（2026-12-10、MISSRIRICA-5G）
 */
async function cleanupBundles() {
	const U = updater();
	if (isDownloadBusy()) {
		trail('cleanup skipped', { reason: 'downloading' });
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
		const now = Date.now();
		const records = loadRecords();
		const latestVersion = readJson(CATALOG_KEY, null)?.version ?? null;
		const remove = new Set(bundlesToDelete(bundles, {
			// list() を待つ間に取得が始まっていたら何も消さない
			busy: isDownloadBusy(),
			busyVersions: [...downloadingVersions],
			keepIds: ['builtin', current.id, kept.previous, next?.id, ...protectedIds],
			latestVersion,
			latestBlocked: latestVersion != null && failureState(loadFailures(), latestVersion, now).blocked,
			currentVersion: current.version,
			nextVersion: next?.version ?? null,
			records,
			now,
		}));
		const left = [];
		for (const b of bundles ?? []) {
			// 消している途中で取得が始まったら、残りは消さない
			if (!remove.has(b.id) || isDownloadBusy()) {
				left.push(b);
				continue;
			}
			try {
				await U.delete({ id: b.id });
				console.log(`[ota] 古い版を消しました: ${b.version} (${b.id})`);
			} catch (error) {
				left.push(b);
				console.log(`[ota] 古い版を消せませんでした: ${b.version} (${b.id}) ${String(error?.message ?? error)}`);
			}
		}
		writeJson(DOWNLOADS_KEY, pruneDownloadRecords(records, left, now));
	} catch (error) {
		console.log(`[ota] 片付けに失敗しました: ${String(error?.message ?? error)}`);
	}
}

/**
 * 更新を確かめて、新しい版があれば取得して next() にする。force なら 1 時間の間隔を無視する。
 * 同梱の版で動いているときも間隔を無視する（2026-12-05）。アプリ本体が更新される（TestFlight・ストア）と、
 * プラグインは取得済みの版を消して同梱の版に戻す（resetWhenUpdate の既定）。間隔を守ると、そのあと最大 1 時間
 * 同梱の古い variant のまま動き、サーバーの版と合わないフォーク・バージョンに戻ったように見えていた
 * @returns {Promise<'none' | 'downloaded' | 'error' | 'skipped'>}
 */
export function checkForUpdate({ force = false } = {}) {
	if (!isNative()) return Promise.resolve('skipped');
	if (checking != null) return checking;
	const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? '0');
	const withinInterval = !force && Date.now() - last < CHECK_INTERVAL_MS;
	checking = (async () => {
		try {
			// 足りない variant・言語の取得が裏で続いている間は確かめない（同じ版名の取得を重ねない。2026-12-10）
			if (isDownloadBusy()) {
				trail('check skipped', { reason: 'downloading' });
				return 'skipped';
			}
			// 間隔の中でも、拾い直せる取得済みの版があれば確かめる（取得の途中で読み直された直後など。2.0.4）
			if (withinInterval && (await bundleInfo()).kind === 'ota' && !(await hasAdoptionCandidate())) return 'skipped';
			const result = await callCheck();
			if (result == null) {
				trail('check failed', {});
				return 'error';
			}
			// 応答を得られたときだけ記録する（通信できなかったら次の機会にすぐ確かめ直す）
			localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
			const U = updater();
			const currentVersion = result.current.kind === 'ota' ? result.current.version : 'builtin';
			if (result.version == null) {
				trail('check', { latest: 'none', reason: result.reason, current: currentVersion, withdrawn: result.currentWithdrawn === true ? 'yes' : undefined });
				// 今の版が取り下げられ、戻す先の版も無い → 裏に回ったときに同梱の版へ戻す
				if (result.currentWithdrawn && result.current.kind === 'ota') localStorage.setItem(PENDING_RESET_KEY, '1');
				return 'none';
			}
			// 起動に失敗して戻された版は、期限までは取り直さない（取り下げか次の版を待つ。期限は ota-state.js）
			const failure = failureState(loadFailures(), result.version, Date.now());
			if (failure.blocked) {
				trail('skip failed version', {
					version: result.version,
					failures: failure.count,
					retry: failure.retryAt == null ? 'never' : new Date(failure.retryAt).toISOString(),
				});
				return 'none';
			}
			const variants = neededVariants();
			const langs = neededLangs();
			const needed = variants.filter((v) => result.catalog?.variants?.[v] != null);
			if (result.version === result.current.version) {
				// 同じ版でも、使う variant や他サーバーで使っている言語が手元に揃っていなければ取り直す
				const missing = [];
				for (const v of needed) {
					if (!(await isVariantAvailable(v))) {
						missing.push(v);
						continue;
					}
					const vAsset = deps?.assets?.variants?.[v];
					const vLangs = Array.isArray(vAsset?.langs) ? langs.filter((l) => vAsset.langs.includes(l)) : [];
					for (const lang of vLangs) {
						if (!(await isVariantLangAvailable(v, lang, vAsset))) {
							missing.push(`${v}:${lang}`);
							break;
						}
					}
				}
				if (missing.length === 0) {
					trail('check', { latest: result.version, current: currentVersion, state: 'up-to-date' });
					return 'none';
				}
			}
			const next = await U.getNextBundle().catch(() => null);
			if (next?.version === result.version && next.id !== result.current.id) {
				const records = loadRecords();
				const nextVars = variantsOfBundle(next, records);
				const nextLangs = langsOfBundle(next, records);
				const coversVariants = nextVars == null || needed.every((v) => nextVars.includes(v));
				const coversLangs = nextLangs == null || langs.every((l) => nextLangs.includes(l));
				if (coversVariants && coversLangs) {
					trail('check', { latest: result.version, current: currentVersion, state: 'next-pending' });
					return 'none'; // 取得済みで切り替え待ち
				}
			}
			// 取得済みで next() にしていない版があれば、取り直さずに使う
			const adopted = await adoptDownloaded(result.version, needed, langs, result.current.id);
			if (adopted === 'waiting') return 'none';
			if (adopted != null) {
				announce(adopted).catch(() => { /* 知らせられなくても切り替えは裏で行われる */ });
				cleanupBundles();
				return 'downloaded';
			}
			trail('check', { latest: result.version, current: currentVersion, state: 'download' });
			const { bundle } = await downloadRelease(result.version, variants, langs);
			protectedIds.add(bundle.id);
			await setNext(bundle, 'download');
			console.log(`[ota] ${bundle.version} を取得しました（次に裏に回ったときに切り替わります）`);
			announce(bundle).catch(() => { /* 知らせられなくても切り替えは裏で行われる */ });
			cleanupBundles();
			return 'downloaded';
		} catch (error) {
			if (error?.otaStage != null) reportFailure(error.otaStage, error, error.otaInfo ?? {}).catch(() => {});
			else trail('check error', { message: sanitizeOtaMessage(error?.message ?? error) });
			return 'error';
		} finally {
			checking = null;
		}
	})();
	return checking;
}

/**
 * Misskey の画面で取得し終えたら一度だけ知らせる。
 * フォーク・バージョンだけの更新（新しい形の版名で n が同じ。Plan 0024）は知らせず、裏に回ったときに黙って切り替える
 */
async function announce(bundle) {
	if (deps?.isMisskeyScreen?.() !== true) return;
	if (localStorage.getItem(ANNOUNCED_KEY) === bundle.version) return;
	const current = await bundleInfo();
	if (!isShellChange(current.version, bundle.version)) {
		localStorage.setItem(ANNOUNCED_KEY, bundle.version);
		trail('announce skipped', { version: bundle.version, reason: 'variants-only' });
		return;
	}
	// 同じ n の版をもう知らせた（または適用して案内した）なら繰り返さない
	if (!isNewShellRevision(readMark(SHELL_ANNOUNCED_MARK_KEY), bundle.version) || !isNewShellRevision(readMark(SHELL_APPLIED_MARK_KEY), bundle.version)) {
		localStorage.setItem(ANNOUNCED_KEY, bundle.version);
		trail('announce skipped', { version: bundle.version, reason: 'already-announced' });
		return;
	}
	localStorage.setItem(ANNOUNCED_KEY, bundle.version);
	writeMark(SHELL_ANNOUNCED_MARK_KEY, bundle.version);
	deps.toast('新しい版を用意しました。再読み込みすると反映されます', {
		actionLabel: '今すぐ再読み込み',
		duration: 20_000,
		onAction: () => {
			updater()?.set({ id: bundle.id }).catch((error) => deps.toast(`切り替えられませんでした: ${String(error?.message ?? error)}`));
		},
	});
}

/** 取得し終えた版にすぐ切り替える（読み直す）。裏で取得したフォーク・バージョンと言語データの「今すぐ切り替える」 */
export async function switchToBundle(bundle) {
	trail('set', { version: bundle.version, how: 'switch' });
	await updater().set({ id: bundle.id });
}

/**
 * 手元にない variant を、その variant を足した版を裏で取得する（新しいサーバーの追加など。2026-12-10 から起動を待たせない）。
 * 呼ぶ側は結果を待たずに近い variant で開き、進み具合を System Message に出す（launcher.js の startBackgroundFetch）。
 * 取得し終えたら next() にする（アプリが裏に回ったときに切り替わる。すぐ切り替えるなら switchToBundle）。取得そのものは打ち切らない。
 * onProgress には { phase: 'prepare' | 'download', percent?, linear? } を渡す（percent の読み方は ota-state.js の downloadStageOf）
 * @returns {Promise<{ ok: true, bundle: object } | { ok: false }>}
 */
export async function fetchMissingVariant(name, onProgress) {
	if (!isNative()) return { ok: false };
	try {
		onProgress?.({ phase: 'prepare' });
		// 保存済みのカタログの版は使わず、今の /check の結果に従う（緊急停止中・審査中のビルド・取り下げなら取得しない）
		const result = await callCheck();
		if (result?.version == null || result.catalog?.variants?.[name] == null) return { ok: false };
		localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
		// 起動に失敗して戻された版は、期限までは取り直さない（近い variant のまま。2.0.4）
		const failure = failureState(loadFailures(), result.version, Date.now());
		if (failure.blocked) {
			trail('skip failed version', { version: result.version, failures: failure.count, for: name });
			return { ok: false };
		}
		const targetLangs = neededLangs();
		trail('fetch variant', { version: result.version, variant: name, langs: targetLangs });
		const { bundle, variants } = await downloadRelease(result.version, neededVariants([name]), targetLangs, onProgress);
		if (!variants.includes(name)) return { ok: false };
		protectedIds.add(bundle.id);
		await setNext(bundle, 'variant-bg');
		localStorage.setItem(ANNOUNCED_KEY, bundle.version);
		cleanupBundles();
		return { ok: true, bundle };
	} catch (error) {
		console.log(`[ota] ${name} を取得できませんでした: ${String(error?.message ?? error)}`);
		if (error?.otaStage != null) reportFailure(error.otaStage, error, error.otaInfo ?? {}).catch(() => {});
		else trail('fetch variant error', { variant: name, message: sanitizeOtaMessage(error?.message ?? error) });
		return { ok: false };
	}
}

/**
 * 手元にない言語データを、その言語を足した版を裏で取得する（起動を待たせない）。
 * 呼ぶ側は代わりの言語で開く。戻り値と進み具合は fetchMissingVariant と同じ
 * @returns {Promise<{ ok: true, bundle: object } | { ok: false }>}
 */
export async function fetchMissingLang(variantName, lang, onProgress) {
	if (!isNative()) return { ok: false };
	try {
		onProgress?.({ phase: 'prepare' });
		const result = await callCheck();
		if (result?.version == null || result.catalog?.variants?.[variantName] == null) return { ok: false };
		localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
		const failure = failureState(loadFailures(), result.version, Date.now());
		if (failure.blocked) {
			trail('skip failed version', { version: result.version, failures: failure.count, for: `${variantName}:${lang}` });
			return { ok: false };
		}
		const targetLangs = neededLangs([lang]);
		trail('fetch lang', { version: result.version, variant: variantName, lang, langs: targetLangs });
		const { bundle, variants, langs } = await downloadRelease(result.version, neededVariants([variantName]), targetLangs, onProgress);
		if (!variants.includes(variantName)) return { ok: false };
		// サーバーが langParts に対応して langs を返したのに要求言語が入っていなければ、切り替えても足りないので使わない
		if (langs != null && !langs.includes(lang)) return { ok: false };
		protectedIds.add(bundle.id);
		await setNext(bundle, 'lang-bg');
		localStorage.setItem(ANNOUNCED_KEY, bundle.version);
		cleanupBundles();
		return { ok: true, bundle };
	} catch (error) {
		console.log(`[ota] ${variantName}/${lang} を取得できませんでした: ${String(error?.message ?? error)}`);
		if (error?.otaStage != null) reportFailure(error.otaStage, error, error.otaInfo ?? {}).catch(() => {});
		else trail('fetch lang error', { variant: variantName, lang, message: sanitizeOtaMessage(error?.message ?? error) });
		return { ok: false };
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
 * 新しい版で起動したときの案内（Plan 0024 項目 3。決め方は ota-version.js の decideUpdateNotice）。
 * - シェルが変わった（n が変わった・古い形の版名）: 「アプリを更新しました（2.0.6（更新 3））」とチェンジログへの「›」
 * - フォーク・バージョンだけが変わった（m だけ）: トーストは出さず、使っているフォーク・バージョンが変わったときだけ
 *   「システムメッセージ」の控えに残す（2026-12-18 オーナー回答。「›」でフォーク・バージョンの更新ログへ移る）
 * - 同梱で起動した: 何も出さず、ストアの版を覚える（次の OTA が同梱と同じシェルか見分けるため）
 */
export function noticeApplied(current) {
	const version = current.version;
	if (typeof version !== 'string' || version === '') return;
	const previous = localStorage.getItem(APPLIED_KEY);
	if (previous === version) return;
	let notice = decideUpdateNotice(previous, version);
	// ロールバック・取り下げ・同梱に戻ったあとで、すでに案内した n の版にまた来たときは知らせない
	if (current.kind === 'ota' && notice === 'shell' && !isNewShellRevision(readMark(SHELL_APPLIED_MARK_KEY), version)) notice = 'none';
	const remember = () => {
		try { localStorage.setItem(APPLIED_KEY, version); } catch { /* 覚えられなければ次の起動でもう一度判定する */ }
	};
	if (current.kind !== 'ota') {
		remember();
		return;
	}
	trail('applied', { version, notice });
	if (notice === 'shell') {
		// next() の版はアプリが裏に回ったときに読み直されるので、この起動は画面に出ていないことが多い。
		// 前面に出てから知らせる。案内済みの記録（otaApplied と印）はトーストを出すときに書く。
		// 先に書くと、前面に出る前にアプリが終わった・読み直されたときに、案内しないまま「案内済み」になる
		// （formal/ota-notice の反例。印があるので、同じ n の m だけの更新でも二度と案内されない）
		whenVisible(() => window.setTimeout(() => {
			remember();
			writeMark(SHELL_APPLIED_MARK_KEY, version);
			deps.toast(`アプリを更新しました（${shellDisplayVersion(version)}）`, { version });
		}, 1200));
		return;
	}
	remember();
	if (notice === 'variants') {
		recordVariantUpdate(previous, version).catch(() => { /* 控えが残せなくても続ける */ });
	}
}

async function recordVariantUpdate(previous, version) {
	const res = await fetch('/changelog-variants.json');
	if (!res.ok) return;
	const entries = normalizeVariantEntries(await res.json());
	const between = variantChangesBetween(entries, previous, version);
	const used = usedVariants();
	const body = variantUpdateMessage(between.variants, used, variantServerLabels());
	// 控えの版は、今の版ではなく更新ログで当たった項目の版（「›」とバッジがその項目に当たるように）
	if (body != null) recordSystemMessage(localStorage, body, { version: latestVariantChangeVersion(between, used) ?? version, log: 'variants' });
}

/**
 * 起動時に一度だけ呼ぶ。
 * @param {{ assets: object, toast: (body: string, options?: object) => void, isMisskeyScreen: () => boolean, loadAccounts: () => object[], onStoreInfo?: () => void, otaBreadcrumb?: (crumb: object) => void, otaFailure?: (report: object) => void }} options
 */
export async function startLiveUpdate(options) {
	deps = options;
	if (!isNative()) return;
	const U = updater();
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') lastHiddenAt = Date.now();
	});
	// notifyAppReady は起動の入口まで進んでから呼ぶ（confirmAppReady。launcher.js が呼ぶ）
	// 前の起動で新しい版が notifyAppReady() を呼べずに戻された（プラグインが約 10 秒で最後に成功した版へ戻す）
	try {
		const failed = await U.getFailedUpdate();
		if (failed?.bundle?.version != null) {
			// 回数を数え、期限つきで除外する（ota-state.js の failureState）。報告は Sentry の準備を待たずに控えにも残る
			const version = failed.bundle.version;
			const list = recordFailure(loadFailures(), version, Date.now());
			writeJson(FAILED_KEY, list);
			const count = list.find((f) => f.version === version)?.count ?? 1;
			reportFailure('rollback', null, { version, reason: 'not-ready', failures: count }).catch(() => {});
			whenVisible(() => window.setTimeout(() => deps.toast(`更新（${failed.bundle.version}）をうまく開けなかったため、前の版に戻しました`), 1200));
		}
	} catch { /* 記録が取れなくても続ける */ }
	const current = await bundleInfo();
	noticeApplied(current);
	// 取得の進み具合のイベントで記録を更新する（どのバンドルの取得か・まだ取得中か）。取得を始めた画面が読み直されたあとも、
	// ネイティブが取得を続けていればこの画面で受けるので、片付けが取得中の版を消さない（ota-state.js の touchDownloadRecord）
	try {
		await U.addListener('updaterEvent', (event) => {
			if (event?.type !== 'download') return;
			const bundle = event.data?.bundle;
			const updated = touchDownloadRecord(loadRecords(), { id: bundle?.id, version: bundle?.version }, Date.now());
			if (updated != null) writeJson(DOWNLOADS_KEY, updated);
		});
	} catch { /* 受けられなくても、取得中の判定は取得の開始から DOWNLOAD_STALE_MS で行う */ }
	cleanupBundles();
	window.setTimeout(() => checkForUpdate(), 3000);
	appPlugin()?.addListener?.('appStateChange', ({ isActive }) => {
		if (!isActive) lastHiddenAt = Date.now();
		if (isActive) {
			checkForUpdate();
		} else if (localStorage.getItem(PENDING_RESET_KEY) === '1') {
			localStorage.removeItem(PENDING_RESET_KEY);
			resetToBuiltin().catch(() => {});
		}
	});
}
