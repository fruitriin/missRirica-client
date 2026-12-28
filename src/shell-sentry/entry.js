// Sentry の SDK。build-shell がこのファイルだけを esbuild で www/sentry.js（ES モジュール）にまとめる。
// launcher.js は「エラー報告を送る」がオンのときだけ動的 import する（オフなら読み込みもしない）。
import * as Sentry from '@sentry/capacitor';
import * as SentryBrowser from '@sentry/browser';
import { bootErrorFingerprint, bootErrorLevel, bootErrorTitle, normalizeBootCause } from './boot-error.js';
import { createSeenSet } from './misskey-api-error.js';
import { createRepeatLimiter } from './repeat-limit.js';
import { shapeEvent } from './shape-event.js';
import { scrubBreadcrumb, scrubEventBreadcrumbs, scrubObject, scrubRequest } from './scrub.js';
import { readLastIdbReload } from '../shell/idb-lost.js';
import { readLastStorageFullReload } from '../shell/storage-full.js';
import { otaFailureTitle } from '../shell/ota-state.js';

function readDevReportsOptIn() {
	try {
		return globalThis.localStorage?.getItem('ririca:sentryDevReports') === 'on';
	} catch {
		return false;
	}
}

const DSN = 'https://998c86c828305928a4bf76d6be403fa7@o4507818342219776.ingest.us.sentry.io/4512532259274752';

// Misskey の API のエラーで送った reason（listener と SDK の既定の handler の両方が拾っても 1 回だけ送る）
const sentApiErrors = createSeenSet();

// 同じエラーの報告をページの読み込みごとに数件までにする数え（repeat-limit.js。読み直すと数え直す）
const repeatLimiter = createRepeatLimiter();

// 最後に前面に戻った時刻（visibilitychange で visible・App の resume）。通信の失敗を送るかの判定に使う
let lastForegroundAt = null;
// 最後に前面に戻った・裏に回った時刻（visibilitychange の両方向・App の resume / pause）。
// 切り替えの瞬間の reject(null) を送らない判定に使う（noise-filter.js の isEmptyRejectionAroundVisibilityChange）
let lastVisibilityChangeAt = null;
let teardownForeground = null;
let teardownGlobalListeners = null;

function trackForeground() {
	if (teardownForeground != null) return;
	const markChange = () => { lastVisibilityChangeAt = Date.now(); };
	const mark = () => {
		lastForegroundAt = Date.now();
		markChange();
	};
	const onVis = () => {
		if (globalThis.document?.visibilityState === 'visible') mark();
		else markChange();
	};
	globalThis.document?.addEventListener('visibilitychange', onVis);
	const appHandles = [];
	const listen = (name, fn) => {
		try {
			const p = globalThis.Capacitor?.Plugins?.App?.addListener?.(name, fn);
			if (p != null && typeof p.then === 'function') {
				p.then((h) => { appHandles.push(h); }, () => { /* App プラグインが無くても visibilitychange で足りる */ });
			}
		} catch { /* 同上 */ }
	};
	listen('resume', mark);
	listen('pause', markChange);
	teardownForeground = () => {
		globalThis.document?.removeEventListener('visibilitychange', onVis);
		for (const h of appHandles.splice(0)) {
			try { h?.remove?.(); } catch { /* 無視 */ }
		}
		teardownForeground = null;
	};
}

// Misskey の画面の起動を始めたか・接続先の API が 1 件でも成功したかを返す関数（launcher.js が initSentry に渡す。
// 通信の記録は launcher.js の fetch・XHR の包みが持っている）。送る時点の状態を読むので、SDK の読み込みが
// 起動や API の成功より後になっても食い違わない
let readApiState = () => null;

function apiState() {
	try {
		return readApiState() ?? null;
	} catch {
		return null; // 状態が読めないときは、落とさない側（送る）に倒す
	}
}

function foregroundState() {
	return {
		online: globalThis.navigator?.onLine,
		visibilityState: globalThis.document?.visibilityState,
		msSinceForeground: lastForegroundAt == null ? null : Date.now() - lastForegroundAt,
		msSinceVisibilityChange: lastVisibilityChangeAt == null ? null : Date.now() - lastVisibilityChangeAt,
	};
}

// 送らない報告（判定は noise-filter.js と repeat-limit.js。shape-event.js から呼ぶ）:
//   - AiScript の実行時エラー（利用者のスクリプトの問題。2026-12-04、MISSRIRICA-Z）
//   - 開発・検証の環境とシミュレータ・エミュレータ（2026-12-04 / 12-06）
//   - IndexedDB の接続切れで、シェルが読み直すもの（2026-12-06、MISSRIRICA-2T。idb-lost.js）
//   - 起動中の localStorage の容量超過で、シェルが idbfallback:: のキーを消して読み直すもの（2026-12-16、MISSRIRICA-6S・6R。storage-full.js）。
//     IndexedDB が使えず Misskey の画面が localStorage に逃げて書ききれなかったもの。読み直しても直らなければ、起動の失敗
//     （原因 storage-full）として launcher.js が報告し、容量超過のエラー自体もタグ storage_full: after-reload で送る
//   - API の ALREADY_*・NOT_REACTED（利用者の操作とサーバーの状態がぶつかっただけ。2026-12-06、NOT_REACTED は 2026-12-16）。
//   - ap/show の REQUEST_FAILED（リモートの投稿・ユーザーを取れなかった。2026-12-16、MISSRIRICA-6W）。
//   - 消えたノートへのリアクション: notes/reactions/create・notes/reactions/delete・notes/reactions の NO_SUCH_NOTE
//     （2026-12-25、MISSRIRICA-4Y、オーナー了承済み。isVanishedNoteReaction）。タイムラインに残っているノートが削除済みで、
//     サーバーが正しく断った結果。notes/show などほかの API の NO_SUCH_NOTE は、共有・通知のタップで開くノートを取れない
//     不具合の手がかりなので送る
//     2026-12-16 から tempura の MisskeyApiError（Error を継承した形。MISSRIRICA-45）にも、この判定と下の管理用 API の権限不足の判定が効く
//     （misskey-api-error.js の isMisskeyApiError）
//   - 端末の状態による通信の失敗（オフライン・裏に回っている・前面に戻った直後。2026-12-05）
//   - Misskey の画面の起動から、接続先の API の成功（2xx）がまだ 1 件も無い間の通信の失敗（2026-12-08、MISSRIRICA-4Q）。
//     起動直後に API が全部 Load failed になった端末側の一時的な通信不可で、起動直後は前面に戻った時刻が無いので上の判定に
//     当たらなかった。一度もつながっていない間の失敗は起動の経路（launcher.js の installBootErrorRescue。起動エラーの報告・
//     通信できない起動の待ち表示と読み直し・診断）が扱う。API が 1 件でも成功したあとの失敗、Riricaメニューでの失敗、
//     起動エラーの報告（kind: boot-error）、通信の失敗以外のエラーは送る
//   - MiAuth・手入力のトークン（タグ token_kind が miauth / manual）で、/api/admin/ の API が PERMISSION_DENIED になったもの
//     （2026-12-08、MISSRIRICA-31）。MiAuth は管理の権限を求めておらず（MIAUTH_PERMISSIONS）、管理画面を開いた結果の権限不足で
//     MissRirica の不具合ではない。MiAuth のアカウントには画面で案内を出している（permission-hint.js）。パスワードログイン（native）のトークンの PERMISSION_DENIED と、
//     /api/admin/ 以外の PERMISSION_DENIED は、求める権限の漏れなど MissRirica の不具合の手がかりなので送る
//   - name が AbortError の reject（2026-12-07、MISSRIRICA-3Y）。画面を離れる・入力し直すなどで、Misskey の画面が
//     自分で止めた通信の Promise を受け止めずに残したもの。失敗ではないので送らない。時間切れ（TimeoutError）は
//     通信の失敗として扱い、上の「端末の状態による通信の失敗」の判定に任せる
//   - 画面が隠れたために中断されたビュー遷移の reject（2026-12-10、MISSRIRICA-5D。isViewTransitionAborted）。name が InvalidStateError で
//     message に「Transition was aborted because of invalid state」を含むもの。Misskey 本体の theme.ts の applyTheme() が
//     startViewTransition を呼んだ直後に画面が隠れると出る（本家 issue #16562）。見た目に影響がなく MissRirica では直せない。
//     ほかの InvalidStateError（IndexedDB など、シェルの不具合の可能性があるもの）は送る。
//     2026-12-13 に iOS の「Skipping view transition because viewport size changed」（遷移の途中で画面の大きさが変わった。MISSRIRICA-5Z）も、
//     2026-12-25 に「Skipping view transition because document visibility state has become hidden」（遷移の途中で裏に回った。MISSRIRICA-2A）も足した
//   - 起動の失敗のうち、ネイティブの診断でサーバーが 5xx を返したもの（2026-12-16、MISSRIRICA-6P。charisskey.com が
//     Cloudflare Tunnel の 530・error 1033）。サーバーの停止で MissRirica では直せない。launcher.js が救済画面ではなく
//     待ちの表示にして 30 秒後に読み直し、その間は送らない（boot-network.js の decideNetworkWait の 'server'）。
//     読み直しても開けないときだけ、原因 server-down としてサーバー（host）ごとの warning で送る（reportBootError。どのサーバーが
//     止まっていたかの記録）。beforeSend ではなく送る側（launcher.js）で止めている
//   - 起動の失敗のうち、裏での起動が一時的な失敗（IndexedDB の切断・ビュー遷移の中断・空の reject・ホストの付かない Load failed）で
//     止まっただけのもの（2026-12-25、MISSRIRICA-55・70・3S・52・83）。launcher.js が救済画面ではなく待ちの表示にし、前面に戻ったら
//     一度だけ読み直す（boot-network.js の decideBootInterrupted）。読み直しても開けないときだけ報告する。
//     あわせて、ネイティブの診断が端末のオフライン・TLS の失敗を記録した起動（MISSRIRICA-6P・8K。navigator.onLine は true）も
//     通信できない起動として待ちにする（decideNetworkWait の 'native-offline'）。どちらも beforeSend ではなく送る側（launcher.js）で止めている
//   - 前面に戻る・裏に回る瞬間（切り替えから 5 秒以内、または裏に回っている間）の、null・undefined での reject
//     （2026-12-16、MISSRIRICA-5P・4N、オーナー了承済み。isEmptyRejectionAroundVisibilityChange）。iOS の WebKit が裏に回ったときに
//     IndexedDB の接続を切り、Misskey 本体の idb-keyval が reject(tx.error = null) になる。画面は動き続け、MissRirica では直せない。
//     ほかの時刻の null の reject と、Error・オブジェクトでの reject は送る
//   - 同じエラー（例外の型＋文言＋例外の起きた側の in-app のフレーム）の 4 件目以降を、ページの読み込みごとに
//     （2026-12-07、MISSRIRICA-24 が 1 台から 5 分で 115 件。起動エラー・版の不一致・テスト送信・フィードバックは数えない）
function beforeSend(event, hint) {
	// 種類分け・まとめ方・題名・タグ（送らない判定を含む）は shape-event.js
	const shaped = shapeEvent(event, hint, {
		devOptIn: readDevReportsOptIn(),
		seenApiErrors: sentApiErrors,
		foreground: foregroundState(),
		apiState: apiState(),
		pathname: globalThis.location?.pathname,
		capacitorException: globalThis.Capacitor?.Exception,
		idbLost: { now: Date.now(), lastReloadAt: readLastIdbReload(globalThis.sessionStorage), pageStartedAt: globalThis.performance?.timeOrigin ?? 0 },
		storageFull: { now: Date.now(), lastReloadAt: readLastStorageFullReload(globalThis.sessionStorage), pageStartedAt: globalThis.performance?.timeOrigin ?? 0 },
		repeatLimiter,
	});
	if (shaped == null) return null;
	// 利用者を特定できる情報は送らない。ip_address を明示的に null にすると、
	// Sentry 側が通信元の IP から利用者の IP・地域を補わなくなる
	event.user = { ip_address: null };
	scrubRequest(event.request);
	scrubEventBreadcrumbs(event);
	scrubObject(event.extra);
	scrubObject(event.contexts);
	stripDist(event);
	return event;
}

/**
 * JS のイベントから dist（ビルド番号）を外す（2026-12-05）。
 * @sentry/capacitor の Release の integration は、init に dist が無いとネイティブのビルド番号を dist に入れる
 * （integrations/release.js の processEvent。beforeSend より前に動く）。ソースマップは dist なしで上げているので
 * （script/upload-sourcemaps.mjs）、dist が付くと照合されず、iOS・Android のイベントがすべて js_no_source になっていた。
 * ネイティブ経由の送信（enableNative）は、組み上がったエンベロープをそのまま渡すだけで
 * （iOS SentrySDK.internal.envelope.capture / Android InternalSentrySdk.captureEnvelope）、dist は付け直されない。
 * ネイティブのクラッシュなどネイティブが作るイベントはこの beforeSend を通らないので、dist はそのまま残る
 */
function stripDist(event) {
	delete event.dist;
	return event;
}

function beforeBreadcrumb(breadcrumb) {
	return scrubBreadcrumb(breadcrumb);
}

/**
 * スタックのファイル名を OS によらず app:///<パス> にそろえる。
 * 実行時の URL は iOS が capacitor://localhost/…、Android が https://localhost/…、
 * Web 開発が http://localhost:4780/… と違う。ソースマップは
 * app:///vite/<flavor>/<lang>/<hash>.js の URL で上げてあるので（script/upload-sourcemaps.mjs）、
 * ここで同じ形にしないと突き合わせられない。
 * @sentry/capacitor の既定の RewriteFrames は Android・Web で http(s) のときに app:// を付けないため、
 * 同じ名前の integration で置き換える（ネイティブのフレームの扱いは既定と同じ）
 */
function rewriteFrame(frame) {
	if (!frame.filename) return frame;
	if (frame.filename === '[native code]' || frame.filename === 'native') {
		frame.in_app = false;
		return frame;
	}
	const origin = globalThis.location?.origin;
	let path = null;
	if (origin && origin !== 'null' && frame.filename.startsWith(`${origin}/`)) {
		path = frame.filename.slice(origin.length);
	} else {
		const m = /^(?:capacitor|https?):\/\/localhost(?::\d+)?(\/.*)$/.exec(frame.filename);
		if (m != null) path = m[1];
	}
	if (path != null) {
		// キャッシュバスタ（?v=...）を外してソースマップの URL と一致させる
		const cleanPath = path.replace(/[?#][\s\S]*$/, '');
		frame.filename = `app://${cleanPath}`;
		frame.in_app = true;
	}
	return frame;
}

/**
 * 捕まえられなかったエラーを addEventListener で拾い直す。
 * Sentry の既定は window.onerror / onunhandledrejection への代入で拾うが、Misskey の boot
 * （packages/frontend/src/boot/common.ts）が起動の終わりにこの 2 つを null にするので、
 * 起動後の frontend のエラーが届かなくなる（2026-12-03 にソースマップの検証で発覚）。
 * Sentry の handler がまだ付いている間は何もしない。同じエラーを 2 回送ることは SDK が防ぐ
 */
function installGlobalListeners() {
	if (teardownGlobalListeners != null) return;
	const onError = (event) => {
		if (window.onerror?.__SENTRY_INSTRUMENTED__ === true || event.error == null) return;
		Sentry.captureException(event.error, { mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false } });
	};
	const onRejection = (event) => {
		if (window.onunhandledrejection?.__SENTRY_INSTRUMENTED__ === true) return;
		Sentry.captureException(event.reason, { mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } });
	};
	window.addEventListener('error', onError);
	window.addEventListener('unhandledrejection', onRejection);
	teardownGlobalListeners = () => {
		window.removeEventListener('error', onError);
		window.removeEventListener('unhandledrejection', onRejection);
		teardownGlobalListeners = null;
	};
}

/**
 * @param {object} options
 * @param {() => ({ booting: boolean, apiSucceeded: boolean }|null)} [options.bootApiState] Misskey の画面の起動を始めたか・
 *   接続先の API が 1 件でも成功したか（launcher.js）。通信の失敗を送るかの判定に使う
 */
export function initSentry({ release, environment, feedbackOnly = false, bootApiState = null }) {
	if (typeof bootApiState === 'function') readApiState = bootApiState;
	if (feedbackOnly) {
		// エラー報告をオフにした端末で、利用者が「バグ報告・要望」を送るときだけ使う（2026-12-05）。
		// エラー・操作の記録・セッション・ネイティブのクラッシュは送らず、送信ボタンを押したフィードバックだけを送る
		Sentry.init({
			dsn: DSN,
			release,
			environment,
			sendDefaultPii: false,
			enableNative: false,
			enableAutoSessionTracking: false,
			defaultIntegrations: false,
			beforeSend: () => null,
			beforeBreadcrumb: () => null,
		}, SentryBrowser.init);
		return;
	}
	installGlobalListeners();
	trackForeground();
	Sentry.init({
		dsn: DSN,
		release,
		environment,
		sendDefaultPii: false,
		beforeSend,
		beforeBreadcrumb,
		// variant の JS の Debug ID（Plan 0028 項目 4。script/inject-debug-ids.mjs）は integration ではなく @sentry/core の prepareEvent が扱う。
		// rewriteFrames より前に実行時のファイル名で frame.debug_id を付け、integration のあとで書き換え後のファイル名
		// （app:///vite/...）を debug_meta.images の code_file にする（@sentry/core 10.76 の applyDebugIds・applyDebugMeta）。
		// そのため integration の並び順を変える必要はない
		integrations: (defaults) => [
			...defaults.filter((integration) => integration.name !== 'RewriteFrames'),
			SentryBrowser.rewriteFramesIntegration({ iteratee: rewriteFrame }),
		],
	}, SentryBrowser.init);
}

/**
 * 以後のすべてのイベントに付けるタグ（variant・接続先など）。値が無いものは付けない。
 * 「この variant だけ」「このサーバーだけ」で起きているかを issue の一覧から絞れるようにする
 */
export function setRiricaTags(tags) {
	for (const [key, value] of Object.entries(tags)) {
		if (typeof value === 'string' && value !== '') Sentry.setTag(key, value);
	}
}

/**
 * サーバーと同梱 frontend のバージョン不一致を警告として送る。
 * サーバーのバージョンごとに 1 つの issue にまとめ、issue 一覧を「同梱が足りない版の一覧」にする
 */
export function reportVersionMismatch({ serverVersion, host, variant, variantVersion }) {
	Sentry.withScope((scope) => {
		scope.setLevel('warning');
		scope.setFingerprint(['version-mismatch', serverVersion]);
		scope.setTags({
			kind: 'version-mismatch',
			server_version: serverVersion,
			server_host: host,
			variant,
			variant_version: variantVersion,
		});
		Sentry.captureMessage(`同梱されていないサーバーのバージョン: ${serverVersion}`);
	});
}

/**
 * frontend の起動エラー（boot.js の「読み込みに失敗しました」画面）を送る。
 * boot.js が自分で捕まえて画面に出すため、SDK の自動収集には乗らない。
 * 原因の種類（cause: 'network' / 'cors' / 'server-down' / 'app-import' / 'other'）と variant の組で 1 issue にまとめる（boot-error.js）。
 * サーバーの停止（server-down）だけは、サーバー（host）ごとに warning でまとめる（MissRirica では直せない。2026-12-16、MISSRIRICA-6P）。
 * conditions は通信の状態（hidden: 起動中に裏に回った / offline / dns: DNS 解決の失敗 / server: サーバーの 5xx /
 * native-offline: ネイティブの診断で端末がオフライン・TLS の失敗〔2026-12-25〕）、
 * retried は「つながったら読み直す」の読み直しのあとの失敗か
 */
export function reportBootError({ details, host, variant, variantVersion, cause, conditions = [], retried = false }) {
	const normalized = normalizeBootCause(cause);
	Sentry.withScope((scope) => {
		scope.setLevel(bootErrorLevel(normalized));
		scope.setFingerprint(bootErrorFingerprint(normalized, variant, host));
		scope.setTags({
			kind: 'boot-error',
			boot_cause: normalized,
			boot_conditions: conditions.length > 0 ? conditions.join(',') : 'none',
			boot_retried: retried ? 'yes' : 'no',
			server_host: host,
			variant,
			variant_version: variantVersion,
		});
		scope.setExtra('details', details);
		Sentry.captureMessage(bootErrorTitle(normalized, variant, host));
	});
}

/**
 * シェルの出来事をパンくずに残す（2026-12-16。今は localStorage の容量超過の読み直し〔category: storage〕だけ）。
 * 中身はキーの件数・大きさだけ（値や URL は入れない）
 */
export function addShellBreadcrumb({ category, message, data, level = 'info' }) {
	Sentry.addBreadcrumb({ category, type: level === 'error' ? 'error' : 'info', level, message, data });
}

/**
 * ライブアップデートの記録をパンくず（category: ota）に残す（2.0.4）。確認・取得の開始・進み具合（25% ごと）・取得の完了・
 * next の設定・適用・失敗・ロールバック。live-update.js が書き、launcher.js がエラー報告がオンのときだけここへ渡す。
 * 中身は版名・variant 名・割合・大きさ・失敗の分類だけ（端末の識別子や URL のクエリは入れない。live-update.js の sanitizeOtaMessage）
 */
export function addOtaBreadcrumb({ message, data, level = 'info' }) {
	Sentry.addBreadcrumb({ category: 'ota', type: level === 'error' ? 'error' : 'info', level, message, data });
}

/**
 * ライブアップデートの取得の失敗とロールバックを送る（2.0.4。OTA を取り込めずに同梱のまま動く端末の原因を探るため）。
 * 段階（ota_stage: manifest / download / next / rollback）と失敗の分類（ota_reason）の組で 1 issue にまとめ、
 * どの版か（ota_version）・今の版（ota_from）・大きさの区分（ota_size）・失敗の回数（ota_failures）をタグに付ける。
 * 端末の空き容量・メモリは、ネイティブ経由の送信で Sentry の device コンテキスト（free_storage・free_memory・low_memory）に入る。
 * extra には取得の大きさ（files・bytes）・variant・端末に残っている版の数・直近の OTA の記録（ota_log。前のページの分も含む）を付ける。
 * 送りすぎの抑え（同じ段階・版・分類は 24 時間に 1 回、オフライン・裏での通信の失敗は送らない）は live-update.js 側で行う。
 * 2026-12-16 から、分類できない失敗（other）も裏に回っているときは送らず、取得の途中で一度でも裏に回った通信の失敗・時間切れ・other も送らない
 * （MISSRIRICA-5G・5Q。Android は裏に回ったアプリの通信を止める。判定は ota-state.js の shouldSendOtaFailure）
 */
export function reportOtaFailure({ stage, reason, tags = {}, extra = {} }) {
	Sentry.withScope((scope) => {
		scope.setLevel(stage === 'rollback' ? 'error' : 'warning');
		scope.setFingerprint(['ota', stage, reason]);
		scope.setTag('kind', 'ota');
		for (const [key, value] of Object.entries(tags)) {
			if (typeof value === 'string' && value !== '') scope.setTag(key, value);
		}
		for (const [key, value] of Object.entries(extra)) {
			if (value !== undefined) scope.setExtra(key, value);
		}
		Sentry.captureMessage(otaFailureTitle(stage, reason));
	});
}

const FEEDBACK_LABELS = { bug: 'バグ', request: '要望' };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Riricaメニューの「バグ報告・要望」を Sentry の User Feedback として送る（2026-12-05 オーナー案。問い合わせフォームの代わり）。
 * エラーの issue 一覧には混ざらず、Feedback の受け箱に入る。種類は先頭の固定文言【バグ】【要望】とタグ feedback_kind で区別する。
 * 返信先は任意で、メールの形なら email、それ以外（Misskey のアカウントなど）は name に入れる。
 * 送れたら true（送信の完了を最大 8 秒待つ）
 */
export async function sendFeedback({ kind, title, body, contact, tags = {} }) {
	const label = FEEDBACK_LABELS[kind] ?? FEEDBACK_LABELS.bug;
	const heading = `【${label}】${String(title ?? '').trim()}`;
	const text = String(body ?? '').trim();
	const params = {
		message: text === '' ? heading : `${heading}\n\n${text}`,
		source: 'ririca-menu',
		tags: { feedback_kind: kind in FEEDBACK_LABELS ? kind : 'bug', ...tags },
	};
	const reply = String(contact ?? '').trim();
	if (EMAIL_RE.test(reply)) params.email = reply;
	else if (reply !== '') params.name = reply;
	Sentry.withScope((scope) => {
		// 利用者を特定できる情報は付けない（返信先は本人が書いたものだけ）
		scope.setUser({ ip_address: null });
		SentryBrowser.captureFeedback(params, {}, scope);
	});
	return await Sentry.flush(8000);
}

export async function closeSentry() {
	teardownGlobalListeners?.();
	teardownForeground?.();
	await Sentry.close(2000);
}
