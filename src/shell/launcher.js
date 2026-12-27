// MissRirica 2.0 ランチャ。
// 役割:
//   1. アカウント台帳（複数サーバー × 複数アカウント）を管理し、選択されたアカウントで
//      Misskey frontend をブートする（本家 base.tsx 相当の環境を動的に組み立てる）
//   2. frontend へ `window.__ririca` ブリッジ（U5 の最初のフック openLauncher）を提供する
//
// 制約（コードから読めないもの）:
// - instance_url メタ・グローバル定数・__ririca ブリッジは、loader（boot.js）と
//   アプリ本体がモジュール評価時に参照するため、boot.js を挿入する「前」に置く必要がある
// - 切替はリロード方式（1.x と同じ）。台帳を書き換えて location.reload() する
// - capacitor://localhost では全インスタンスが同一オリジン = localStorage を共有するため、
//   接続先が前回と変わったブートでは frontend のインスタンスキャッシュ
//   （'instance' / 'instanceCachedAt'）を消して混線を防ぐ

import { setupAndroidBackButton } from './back-button.js';
import { setupAndroidClipboardRead } from './clipboard.js';
import { instanceRewrite } from './instance-path.js';
import { isCrossOrigin } from './cross-origin-credentials.js';
import { pathAfterAccountSwitch } from './account-switch.js';
import { accountTokenFor } from './account-token.js';
import { accountForBoot, accountForLedger } from './account-snapshot.js';
import { installEmbedRewrite } from './embed-relay.js';
import { hasQuirk, recommendVariant as selectVariantByRules, recommendVariantDetail, sameServerVersion, variantLabelsFromRules } from './variant-select.js';
import { reselectAutoVariants, variantToSave } from './variant-reselect.js';
import { autoSwitchKey, autoSwitchTried, clearPendingSwitchNotice, createSendingCounter, markAutoSwitch, onlyWaitingForSend, savePendingSwitchNotice, snapshotForSwitch, switchBlockers, takePendingSwitchNotice } from './variant-auto-switch.js';
import { withParticle } from './ja-particle.js';
import { shareHandoff } from './share-dialog.js';
import { alertDialog, confirmDialog } from './dialog.js';
import { createRequest as createServerProbeRequest, displayHost as previewHost, isOldMiauthServer, parseServerInput, probeServer } from './server-preview.js';
import { formatUsers, suggestQueryOf, suggestServers } from './server-suggest.js';
import { CAPTCHA_GUIDE, describeSigninFailure, interpretLegacySignin, isSigninFlowMissing, securitySettingsUrl } from './signin-error.js';
import { createShellUserAgent } from './user-agent.js';
import { describeProbeResponse, nativeGetFailure, postJson } from './native-http.js';
import { SERVER_DOWN_RETRY_MS, allApiFailedByNetwork, canRetryNow, classifyBootError, decideBootInterrupted, decideNetworkWait, isCorsMissingProbeText, isDnsFailureText, isNativeOfflineText, isNetworkFetchError, isServerDownProbeText, networkWaitMessage, parseBootErrorCodes } from './boot-network.js';
import { IDB_LOST_RELOAD_KEY, decideIdbLost, isIdbConnectionLost, readLastIdbReload } from './idb-lost.js';
import {
	STORAGE_FULL_RELOAD_KEY,
	decideBootStorageFull,
	decideStorageFull,
	describeStorageFull,
	isQuotaExceededError,
	measureIdbFallbackKeys,
	readLastStorageFullReload,
	removeIdbFallbackKeys,
	wrapStorageSetItemForFallback,
} from './storage-full.js';
import { wrapStorageClearKeepingShellKeys } from './storage-clear.js';
import {
	availableVariantLangs,
	availableVariants,
	bundleInfo,
	checkForUpdate,
	confirmAppReady,
	fetchMissingLang,
	fetchMissingVariant,
	isVariantAvailable,
	isVariantLangAvailable,
	markLangUsed,
	markVariantUsed,
	refreshCatalog,
	resetToBuiltin,
	serverCatalog,
	startLiveUpdate,
	storeUpdate,
	switchToBundle,
	variantRules,
	variantServerLabels,
} from './live-update.js';
import {
	clearDeferredWantedLang,
	langToPin,
	pickFallbackLang,
	resolveDesiredBootLang,
	saveDeferredWantedLang,
} from './lang-delivery.js';
import { shouldShowStoreNotice } from './store-update.js';
import { countLaunch } from './launch-count.js';
import { backgroundFetchMessage, fallbackLangPhrase, fallbackScreenPhrase, langDisplayName, variantSubject } from './ota-progress-view.js';
import { downloadStageOf } from './ota-state.js';
import { changelogEntryMatches, changelogEntryTitle, findChangelogEntry } from './changelog.js';
import { shellDisplayVersion, shellRevOf } from './ota-version.js';
import { describeVariantChange, findVariantChangelogEntry, normalizeVariantEntries } from './variant-changelog.js';
import { loadSystemMessages, recordSystemMessage } from './system-messages.js';
import { catalogVariantFor, variantBaseVersion } from './version-mismatch.js';
import { PERMISSION_HINT_MESSAGE, createPermissionHint } from './permission-hint.js';
import { emojisPostFallback } from './emojis-fallback.js';
import { displayHost, isLocalHostname, normalizeInstanceUrl } from './host-util.js';
import {
	ACTIVE_KEY,
	EXPECT_ACCOUNT_KEY,
	VISITOR_KEY,
	loadAccounts,
	migrateLegacy,
	mirrorAccountsForShareSheet,
	moveServer,
	removeAccount,
	toEntry,
	upsertAccount,
	upsertAccountsBatch,
} from './ledger.js';
import {
	PROFILE_PREFIX,
	flushInstanceStorage,
	skipOnboarding,
	stripIdbFallbackFromProfiles,
	switchStorageProfile,
} from './storage-profile.js';
import { describeFailure } from './failure-format.js';
import { miauthPermissionsFor } from './miauth-permissions.js';
import { singleFlight } from './single-flight.js';
import { installAmbientAudioSession } from './audio-session.js';
import { installTrackerBlock, sanitizeCachedInstance } from './tracker-block.js';
import { LAUNCHER_VIEW_KEY, launcherViewFor } from './launcher-intent.js';

// 起動トーストを最後に出した「variant@版」をサーバーごとに覚える（{ [instanceUrl]: string }）。
// ririca: 接頭辞なのでサーバー別プロファイルの退避・復元の対象外になり、切替・再起動を跨いで残る
const VARIANT_TOAST_SHOWN_KEY = 'ririca:variantToastShown';
// バージョン不一致トーストを最後に出した「サーバーの版|variant@版」をサーバーごとに覚える
const VERSION_MISMATCH_SHOWN_KEY = 'ririca:versionMismatchShown';
const FORCE_LAUNCHER_KEY = 'ririca:forceLauncher'; // __ririca.openLauncher() が立てるフラグ
const OPEN_NOTIFY_KEY = 'ririca:openNotifySettings'; // __ririca.openNotificationSettings() が立てるフラグ
const LAST_BOOT_KEY = 'ririca:lastBootOrigin';
// variant の画面の描画先の要素 id。CherryPick 系（kokonect-link/cherrypick・hataskey）は #cherrypick_app に描く（2026-12-17）。
// Cluckey（Calckey 系）は #cluckey_app（古い版は #calckey_app）に描く（2026-12-20、Plan 0018）
const APP_MOUNT_IDS = ['misskey_app', 'cherrypick_app', 'cluckey_app', 'calckey_app'];
const ERROR_REPORTING_KEY = 'ririca:errorReporting'; // 'off' のとき以外は Sentry へ送る（既定オン）
const ERROR_REPORTING_NOTICE_KEY = 'ririca:errorReportingNotice'; // 既定オンの案内を出したか（一度だけ出す）
const LAUNCH_COUNT_KEY = 'ririca:launchCount'; // 起動回数（不具合の報告先の案内を 20 回に 1 回出す）
const LAUNCH_COUNTED_KEY = 'ririca:launchCounted'; // この起動でもう数えた印（sessionStorage。サーバーの切り替えでは数えない）
const STORE_NOTICE_SHOWN_KEY = 'ririca:storeNoticeShown'; // 同じ起動のあいだに出した版（sessionStorage。再起動で消える）

// エラー報告。オフにしていなければ SDK（/sentry.js）を読み込んで初期化する。
// 既定はオン（2026-12-04 オーナー判断。オプトインでは報告がほぼ届かず、同梱の更新に必要な
// バージョン不一致すら把握できなかった）。キーが無い＝一度も触っていない、なのでオンとして扱う
// frontend も同じ window で動くので、全 variant の JS エラーもここで拾える
let sentryModule = null;
// エラー報告がオフの端末で「バグ報告・要望」を送るために、フィードバック専用で初期化したか
let sentryFeedbackOnly = false;
// 初期化の二重実行を防ぐ（コールド起動で複数箇所からほぼ同時に呼ばれるため）
let sentryLoadPromise = null;
let sentryLoadingFeedbackOnly = null;
// 版を問わず使うメタ情報（ririca-assets.json）。ライブアップデートの版では全 variant の情報と版名が入っている
const assetsPromise = fetch('/ririca-assets.json').then((r) => r.json());

function loadSentry({ feedbackOnly }) {
	if (sentryLoadPromise != null && sentryLoadingFeedbackOnly === feedbackOnly) return sentryLoadPromise;
	const prev = sentryLoadPromise;
	sentryLoadingFeedbackOnly = feedbackOnly;
	const task = (async () => {
		if (prev != null) await prev.catch(() => null);
		if (sentryModule != null && sentryFeedbackOnly === feedbackOnly) return sentryModule;
		if (sentryModule != null) {
			await sentryModule.closeSentry().catch(() => {});
			sentryModule = null;
		}
		try {
			const mod = await import('/sentry.js');
			let release = 'missririca';
			try {
				const assets = await assetsPromise;
				if (assets?.shellVersion) release = `missririca@${assets.shellVersion}`;
			} catch { /* 版が取れなくても送信はする */ }
			const platform = window.Capacitor?.getPlatform?.() ?? 'web';
			mod.initSentry({ release, environment: platform, feedbackOnly, bootApiState });
			sentryModule = mod;
			sentryFeedbackOnly = feedbackOnly;
		} catch (error) {
			sentryModule = null;
			console.log(`エラー報告の初期化に失敗しました: ${String(error)}`);
		}
		return sentryModule;
	})().finally(() => {
		if (sentryLoadPromise === task) {
			sentryLoadPromise = null;
			sentryLoadingFeedbackOnly = null;
		}
	});
	sentryLoadPromise = task;
	return task;
}
async function startErrorReporting() {
	if (localStorage.getItem(ERROR_REPORTING_KEY) === 'off') return null;
	if (sentryModule != null && !sentryFeedbackOnly) return sentryModule;
	return loadSentry({ feedbackOnly: false });
}
// 「バグ報告・要望」の送信用。エラー報告がオンならそのまま、オフならフィードバックだけを送る形で初期化する
async function sentryForFeedback() {
	if (localStorage.getItem(ERROR_REPORTING_KEY) !== 'off') return startErrorReporting();
	return sentryModule ?? loadSentry({ feedbackOnly: true });
}
// 初期ブート（起動 URL・variant 解決）のクリティカルパスを塞がないよう、アイドル/マイクロタスク後に Sentry を読む
if (typeof window.requestIdleCallback === 'function') {
	window.requestIdleCallback(() => { startErrorReporting(); }, { timeout: 1500 });
} else {
	window.setTimeout(() => { startErrorReporting(); }, 0);
}
// シェルがネイティブ（CapacitorHttp）で送る通信の User-Agent（`MissRirica/<版> (<OS> <版>; Capacitor)`。
// user-agent.js）。Web では null で、ブラウザの UA のまま送る
let shellUserAgentPromise = null;
function shellUserAgent() {
	shellUserAgentPromise ??= assetsPromise.catch(() => null)
		.then((assets) => createShellUserAgent(window, assets?.shellVersion))
		.catch(() => null);
	return shellUserAgentPromise;
}
/** CapacitorHttp の headers に足す User-Agent（Web では空） */
async function userAgentHeader() {
	const ua = await shellUserAgent();
	return ua == null ? {} : { 'User-Agent': ua };
}
/** 接続先のサーバーへの JSON の POST。ネイティブでは CapacitorHttp（CORS の外側）、Web では fetch（native-http.js） */
function shellPost(options) {
	return postJson(options, { capacitor: window.Capacitor, fetch: (...args) => window.fetch(...args), userAgentHeader });
}
// ライブアップデート。起動直後に notifyAppReady() を呼ぶ（呼ばない版は前の版に戻る）
let showingMisskey = false; // ログイン中の Misskey の画面を表示している
let variantScreenShown = false; // Misskey の画面（ログイン中・ログインなしとも）が描かれた（confirmWhenMounted）。裏で取ったフォーク・バージョンへ自動で切り替えてよい目安（variant-auto-switch.js）
// 終わっていない送信（GET 以外の fetch・XHR）の件数。送信の途中では自動で切り替えない（variant-auto-switch.js。下の fetch・XHR の包みが数える）
const sendingRequests = createSendingCounter();
assetsPromise.then((assets) => startLiveUpdate({
	assets,
	toast: (body, options) => showSystemToast(body, options),
	isMisskeyScreen: () => showingMisskey,
	loadAccounts: () => loadAccounts(),
	onStoreInfo: () => refreshStoreNotice(),
	// OTA の記録と失敗（2.0.4）。エラー報告がオフなら何もしない（live-update.js の控え ririca:otaLog には残る）
	otaBreadcrumb: (crumb) => {
		startErrorReporting().then((mod) => mod?.addOtaBreadcrumb?.(crumb)).catch(() => {});
	},
	otaFailure: (report) => {
		startErrorReporting().then((mod) => mod?.reportOtaFailure?.(report)).catch(() => {});
	},
})).then(() => {
	// 前回の /check で覚えたストアの版でも知らせる（/check は 1 時間に 1 回までなので、起動直後に来ないことがある）。
	// ほかの案内（エラー報告・報告先）と重ならないよう少し遅らせる
	window.setTimeout(() => refreshStoreNotice(), 5000);
}).catch((error) => console.log(`ライブアップデートの準備に失敗しました: ${String(error)}`));

// ストアの更新のお知らせ（2026-12-05、オーナーの依頼）。ストアにこの端末より新しい版があれば知らせる。
// ライブアップデートでは届かないネイティブの修正（2.0.2 の一部の端末が OTA を取り込めない不具合など）を、
// ストアから入れてもらうため。シェルの新機能だが、ストアの更新を促すものなので OTA でも配る（CLAUDE.repo.md）。
// 起動のたびに一度出す（「閉じる」はその起動のあいだだけ）。Riricaメニューの版の下には常に出す
const STORE_NAMES = { ios: 'App Store', android: 'Google Play' };
/** ストアのページを開く（_blank は Capacitor がシステムに渡す。iOS は App Store、Android は Play ストアのアプリが開く） */
function openStorePage(url) {
	window.open(url, '_blank', 'noopener');
}
async function refreshStoreNotice() {
	let update = null;
	try { update = await storeUpdate(); } catch { update = null; }
	renderStoreLine(update);
	let shownVersion = null;
	try {
		shownVersion = sessionStorage.getItem(STORE_NOTICE_SHOWN_KEY);
	} catch { /* 読めなければ出す */ }
	if (!shouldShowStoreNotice(update, { shownVersion })) return;
	try { sessionStorage.setItem(STORE_NOTICE_SHOWN_KEY, update.version); } catch { /* 覚えられなくても出す */ }
	const storeName = STORE_NAMES[window.Capacitor?.getPlatform?.()] ?? 'ストア';
	showSystemToast(`${storeName} に MissRirica の新しい版（${update.version}）があります。ストアから更新してください（お使いの版は ${update.native}）`, {
		actionLabel: 'ストアを開く',
		onAction: () => openStorePage(update.url),
		secondaryLabel: '閉じる',
		onSecondary: () => { /* トーストを閉じるだけ（次の起動ではまた出す） */ },
		duration: 30_000,
	});
}
/** Riricaメニューの版の下に「ストアに 2.0.3 があります」を出す（閉じたあとも出す。押すとストアを開く） */
function renderStoreLine(update) {
	const el = document.getElementById('launcher-store');
	if (el == null) return;
	el.hidden = update == null;
	if (update == null) return;
	el.textContent = `ストアに ${update.version} があります（お使いの版は ${update.native}）`;
	el.onclick = () => openStorePage(update.url);
}
// エラー報告に今のバンドルの版（同梱か OTA か）を付ける
// （同梱の版の版名は ririca-assets.json の shellVersion なので、読み終えてから付ける）
// shell_rev はシェルの更新の番号（版名の n。同梱は 0、古い形の版名では付けない。Plan 0024）。release 名は版名のまま
assetsPromise.catch(() => null).then(() => bundleInfo())
	.then((b) => startErrorReporting().then((mod) => mod?.setRiricaTags({
		bundle: b.version ?? '',
		bundle_kind: b.kind,
		shell_rev: shellRevOf(b.version) == null ? '' : String(shellRevOf(b.version)),
	})))
	.catch(() => { /* タグが付けられなくても続ける */ });
// 既定オンの案内（一度だけ）。初回は Riricaメニューの上に、既存の利用者は更新後の最初の起動で出る
if (localStorage.getItem(ERROR_REPORTING_KEY) !== 'off' && localStorage.getItem(ERROR_REPORTING_NOTICE_KEY) == null) {
	try { localStorage.setItem(ERROR_REPORTING_NOTICE_KEY, '1'); } catch { /* 保存できなければ次の起動でもう一度出る */ }
	window.setTimeout(() => showSystemToast('不具合を直すため、アプリのエラーを開発者に送っています。Riricaメニューの「エラーの自動収集」でオフにできます'), 1500);
}
// 新規ユーザー登録の案内先（Misskey のサーバー一覧。外部サイト）
const SIGNUP_GUIDE_URL = 'https://servers.misskey.ink/';
// push 中継（relay/ 参照）
const RELAY_URL = 'https://ririca.riinswork.space';
// 「アカウント付きでブートした」ことの印。次のロードで account が消えていたら
// アプリ内でのサインアウト（またはトークン失効による自動サインアウト）とみなす
// EXPECT_ACCOUNT_KEY は ledger.js から import（台帳操作と共有）

const launcherEl = document.getElementById('launcher');
const accountsEl = document.getElementById('account-list');
const formEl = document.getElementById('launcher-form');
const instanceInput = document.getElementById('instance-url');
const tokenInput = document.getElementById('access-token');
const connectButton = document.getElementById('connect-button');
const miauthButton = document.getElementById('miauth-button');
const miauthStatusEl = document.getElementById('miauth-status');
const miauthVersionNoteEl = document.getElementById('miauth-version-note');
const connectStartEl = document.getElementById('connect-start');
const connectSigninEl = document.getElementById('connect-signin');
const loginStartButton = document.getElementById('login-start-button');
const connectBackButton = document.getElementById('connect-back');
const tabsEl = document.getElementById('launcher-tabs');
const tabAccountsEl = document.getElementById('tab-accounts');
const tabConnectEl = document.getElementById('tab-connect');
const tabNotifyEl = document.getElementById('tab-notify');
const tabMessagesEl = document.getElementById('tab-messages');
const notifyListEl = document.getElementById('notify-list');
const signupButton = document.getElementById('signup-button');
const errorEl = document.getElementById('launcher-error');
const signinUsernameInput = document.getElementById('signin-username');
const signinPasswordInput = document.getElementById('signin-password');
const signinOtpRow = document.getElementById('signin-otp-row');
const signinOtpInput = document.getElementById('signin-otp');
const signinButton = document.getElementById('signin-button');
const serverPreviewEl = document.getElementById('server-preview');
const serverSuggestEl = document.getElementById('server-suggest');
const otpCaptchaNoteEl = document.getElementById('signin-otp-captcha-note');
const otpCaptchaTextEl = document.getElementById('signin-otp-captcha-text');
const captchaHelpEl = document.getElementById('signin-captcha-help');

function showError(message, anchorEl) {
	errorEl.textContent = message;
	errorEl.hidden = false;
	// フォーム末尾に固定だと発火元のボタンから遠く、画面外で気づけないことがある。
	// 発火元が分かるときはその「直前」（ボタンのすぐ上）へ移動し、見える位置まで
	// スクロールする。直後だとボタンが画面下端にあるときエラーが画面外に出る
	if (anchorEl != null) anchorEl.insertAdjacentElement('beforebegin', errorEl);
	errorEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ---- 台帳（実体は ./ledger.js） -------------------------------------------

// ---- push 購読 -------------------------------------------------------------
// ログイン成功時に FCM トークンを取り、中継に購読を作って Misskey の sw/register へ登録する。
// 失敗しても接続自体は成立させる（通知なしで使える）。iOS は APNs キー設定後に解禁する

// 購読が無ければ作り、FCM トークンが変わっていれば作り直す
async function ensurePushSubscription(entry) {
	try {
		// sw/register は secure: true（ネイティブセッショントークン限定、GHSA-7pxq-6xx9-xpgm）。
		// MiAuth トークンでは恒久的に通らず、403 を検出済みのエントリも再試行しない
		if (entry.tokenKind === 'miauth' || entry.pushUnavailable) return;
		if (entry.push == null) {
			await subscribePush(entry);
			return;
		}
		const cap = window.Capacitor;
		if (cap?.getPlatform == null || cap.getPlatform() === 'web') return;
		const messaging = cap.Plugins?.FirebaseMessaging;
		if (messaging == null) return;
		const { token } = await messaging.getToken();
		if (typeof token === 'string' && token !== '' && token !== entry.push.fcmToken) {
			await unsubscribePush(entry);
			entry.push = null;
			await subscribePush(entry);
		}
	} catch (error) {
		console.log(`push 購読の確認に失敗しました: ${String(error)}`);
	}
}

async function subscribePush(entry) {
	try {
		const cap = window.Capacitor;
		// web（開発プレビュー等）では何もしない。iOS / Android はプラグインがあれば購読する
		// （iOS シミュレータは APNs を受けられないため getToken が失敗し、通知なしで続行になる）
		if (cap?.getPlatform == null || cap.getPlatform() === 'web') return;
		// バンドラ無し構成では、ネイティブ登録済みプラグインに Capacitor.Plugins でアクセスする
		const messaging = cap.Plugins?.FirebaseMessaging ?? cap.registerPlugin?.('FirebaseMessaging');
		if (messaging == null) {
			console.log('push: FirebaseMessaging プラグインが見つかりません');
			return;
		}
		const perm = await messaging.requestPermissions();
		if (perm?.receive !== 'granted') return;
		const { token: fcmToken } = await messaging.getToken();
		if (typeof fcmToken !== 'string' || fcmToken.length === 0) {
			// 毎起動のノイズを避け、1セッション1回だけ知らせる（レビュー L7）
			if (!fcmWarned) {
				fcmWarned = true;
				showSystemToast('通知の準備に失敗しました（FCM トークン未取得。通知なしで続行します）');
			}
			return;
		}

		const subRes = await fetch(`${RELAY_URL}/subscriptions`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ fcmToken, instanceUrl: entry.instanceUrl }),
			signal: AbortSignal.timeout(15_000),
		});
		if (!subRes.ok) {
			if (!relayWarnedOrigins.has(entry.instanceUrl)) {
				relayWarnedOrigins.add(entry.instanceUrl);
				const detail = await subRes.text().catch(() => '');
				console.warn(`push: relay /subscriptions が HTTP ${subRes.status} を返しました（${entry.instanceUrl}）${detail.slice(0, 160)}`);
			}
			return;
		}
		const sub = await subRes.json();

		let registered = false;
		try {
			const reg = await fetch(`${entry.instanceUrl}/api/sw/register`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					i: entry.account.token,
					endpoint: sub.endpoint,
					auth: sub.keys.auth,
					publickey: sub.keys.p256dh,
					sendReadMessage: false,
				}),
				signal: AbortSignal.timeout(15_000),
			});
			registered = reg.ok;
			let accessDenied = reg.status === 403;
			if (!reg.ok) {
				const body = await reg.text().catch(() => '');
				// sw/register はネイティブのセッショントークン限定（secure）。MiAuth・手入力のトークンでは
				// サーバーの版によって 403 か 400 + ACCESS_DENIED が返り、何度試しても通らない
				accessDenied ||= /ACCESS_DENIED/.test(body);
				if (accessDenied) {
					showSystemToast('このアカウントでは通知を受け取れません（ブラウザで承認・トークンでログインしたアカウントのため）。パスワードでログインし直すと通知を受け取れます');
				} else {
					// 黙って失敗すると「通知が来ない」になるまで気づけないので、理由を見せる
					showSystemToast(`通知の購読登録に失敗しました（HTTP ${reg.status}）${body.slice(0, 120)}`);
				}
			}
			if (accessDenied) {
				// このトークン種別では今後も通らないので、以後の起動で再試行しない
				entry.pushUnavailable = true;
				upsertAccount(entry);
				console.log('push: このトークンでは購読登録できません（sw/register 403 / ACCESS_DENIED）。パスワードログインなら通知を受け取れます');
			}
		} finally {
			if (!registered) {
				// インスタンス側に登録できなければ（失敗・タイムアウト問わず）中継側の購読も残さない
				await fetch(`${RELAY_URL}/subscriptions/${sub.id}`, {
					method: 'DELETE',
					headers: { 'X-Delete-Token': sub.deleteToken },
					signal: AbortSignal.timeout(10_000),
				}).catch(() => {});
			}
		}
		if (!registered) return;

		// auth / p256dh は sw/unregister の必須パラメータなので保存しておく
		entry.push = {
			id: sub.id,
			endpoint: sub.endpoint,
			auth: sub.keys.auth,
			p256dh: sub.keys.p256dh,
			deleteToken: sub.deleteToken,
			fcmToken,
		};
		// 新しい購読は relay 既定（相手の名前 + 本文）で作られるので、ユーザーが既定の
		// 文面を変えていればそれを適用する（失敗しても通知自体は既定文面で届く）
		const defaultStyle = loadNotifyStyleDefault();
		if (!isBuiltinNotifyStyle(defaultStyle) && entry.notifyStyleCustom !== true) {
			await patchNotifyStyle(entry, defaultStyle).catch(() => {});
		}
		upsertAccount(entry);
	} catch (error) {
		console.log(`push の購読に失敗しました（通知なしで続行）: ${String(error)}`);
		showSystemToast(`通知の設定に失敗しました（通知なしで続行します）: ${String(error).slice(0, 140)}`);
	}
}

let fcmWarned = false;
const relayWarnedOrigins = new Set();

// 通知の許可を求める（購読はしない）。ダイアログが出るのは OS がまだ確認していないときだけで、
// 許可・拒否済みなら今の状態を返すだけになる。web（開発プレビュー）では何もしない
async function requestNotificationPermission() {
	try {
		const cap = window.Capacitor;
		if (cap?.getPlatform == null || cap.getPlatform() === 'web') return null;
		const messaging = cap.Plugins?.FirebaseMessaging ?? cap.registerPlugin?.('FirebaseMessaging');
		if (messaging == null) return null;
		const perm = await messaging.requestPermissions();
		return perm?.receive ?? null;
	} catch (error) {
		console.log(`通知の許可の確認に失敗しました: ${String(error)}`);
		return null;
	}
}

const PENDING_UNSUB_KEY = 'ririca:pendingUnsubs';

async function unsubscribePush(entry) {
	if (entry?.push == null) return;
	let ok = true;
	try {
		// sw/unregister は endpoint・auth・publickey の3つが必須。
		// 鍵を保存していない旧形式の entry.push では呼ばない（必ず 400 になる）。
		// その場合、中継側の購読を消せば以後の配送が 410 になり、Misskey 側が購読を掃除する
		if (entry.push.auth != null && entry.push.p256dh != null) {
			const un = await fetch(`${entry.instanceUrl}/api/sw/unregister`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					i: entry.account.token,
					endpoint: entry.push.endpoint,
					auth: entry.push.auth,
					publickey: entry.push.p256dh,
				}),
				signal: AbortSignal.timeout(15_000),
			}).catch(() => null);
			if (un == null || !un.ok) ok = false;
		}
		const del = await fetch(`${RELAY_URL}/subscriptions/${entry.push.id}`, {
			method: 'DELETE',
			headers: { 'X-Delete-Token': entry.push.deleteToken },
			signal: AbortSignal.timeout(10_000),
		}).catch(() => null);
		// 404 は既に消えている = 成功扱い
		if (del == null || !(del.ok || del.status === 404)) ok = false;
	} catch {
		ok = false;
	}
	if (!ok) {
		// オフライン等で後始末に失敗した購読は保留リストに残し、次回起動時に再試行する
		try {
			const pending = JSON.parse(localStorage.getItem(PENDING_UNSUB_KEY) ?? '[]');
			pending.push({ instanceUrl: entry.instanceUrl, token: entry.account.token, push: entry.push });
			localStorage.setItem(PENDING_UNSUB_KEY, JSON.stringify(pending.slice(-20)));
		} catch { /* 保留リスト自体の破損は諦める */ }
	}
}

// 前回失敗した購読解除の再試行（起動時に fire-and-forget で呼ぶ）
async function retryPendingUnsubs() {
	let pending;
	try {
		pending = JSON.parse(localStorage.getItem(PENDING_UNSUB_KEY) ?? '[]');
	} catch {
		pending = [];
	}
	if (!Array.isArray(pending) || pending.length === 0) return;
	localStorage.removeItem(PENDING_UNSUB_KEY);
	for (const item of pending) {
		await unsubscribePush({ instanceUrl: item.instanceUrl, account: { token: item.token }, push: item.push });
	}
}

// ---- ブート（URL 正規化は ./host-util.js） ----------------------------------

// Misskey の通知ポップアップ風のシステムトースト。タイトルは固定で System Message、
// アイコンは Ririca アイコン。アプリ本体には触れず、シェルが body 直下に描画する
// options: { actionLabel, onAction, duration } … 操作のボタンを 1 つ付けられる（ライブアップデートの「今すぐ再読み込み」など）
//          { record: false } … 「システムメッセージ」タブの控えに残さない（「確かめています…」のような途中経過）
//          { version } … アプリの更新の知らせ。控えからその版のチェンジログへ移れる
//          { persistent: true } … 自動で消さない（裏での取得の進み具合など。閉じるのはボタンか close()。2026-12-10）
// 戻り値: { setBody(text), setActions([{ label, onClick, secondary? }]), close() } … 出したあとに本文とボタンを差し替える
function showSystemToast(body, options = {}) {
	if (options.record !== false) recordSystemMessage(localStorage, body, { version: options.version });
	const el = document.createElement('div');
	el.className = 'ririca-system-toast';
	const icon = document.createElement('img');
	// 深いパス（/settings/... からのリロード後など）でも解決できるよう絶対パスにする
	icon.src = '/ririca-icon.png';
	icon.alt = '';
	const textBox = document.createElement('div');
	textBox.className = 'toast-text';
	const header = document.createElement('div');
	header.className = 'toast-header';
	header.textContent = 'System Message';
	const bodyEl = document.createElement('div');
	bodyEl.className = 'toast-body';
	bodyEl.textContent = body;
	textBox.append(header, bodyEl);
	el.append(icon, textBox);
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		el.classList.remove('visible');
		window.setTimeout(() => el.remove(), 400);
	};
	// 操作のボタン（押すとトーストを閉じてから onClick）。secondary は枠だけの控えめなボタン
	let row = null;
	const setActions = (actions) => {
		row?.remove();
		row = null;
		el.classList.toggle('has-action', actions.length > 0);
		if (actions.length === 0) return;
		row = document.createElement('div');
		row.className = 'toast-actions';
		for (const { label, onClick, secondary } of actions) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = secondary ? 'toast-action secondary' : 'toast-action';
			button.textContent = label;
			button.addEventListener('click', () => {
				close();
				onClick();
			});
			row.append(button);
		}
		textBox.append(row);
	};
	const initial = [];
	if (typeof options.actionLabel === 'string' && typeof options.onAction === 'function') {
		initial.push({ label: options.actionLabel, onClick: options.onAction });
	}
	if (typeof options.secondaryLabel === 'string' && typeof options.onSecondary === 'function') {
		initial.push({ label: options.secondaryLabel, onClick: options.onSecondary, secondary: true });
	}
	setActions(initial);
	// 複数のトーストが同時に出ても重ならないよう、縦に積むコンテナに入れる。
	// 出しておく間に frontend の起動が body を組み替えても見えるよう、差し替えのたびに付け直す
	const attach = () => {
		if (closed || el.isConnected) return;
		let stack = document.getElementById('ririca-toast-stack');
		if (stack == null) {
			stack = document.createElement('div');
			stack.id = 'ririca-toast-stack';
			document.body.appendChild(stack);
		}
		stack.appendChild(el);
	};
	attach();
	window.requestAnimationFrame(() => el.classList.add('visible'));
	if (options.persistent !== true) window.setTimeout(close, options.duration ?? 6000);
	return {
		setBody(text) {
			bodyEl.textContent = text;
			attach();
		},
		setActions(actions) {
			setActions(actions);
			attach();
		},
		close,
	};
}

// ---- frontend variant --------------------------------------------------------

// インスタンスの version 文字列から推奨 variant を決める。判定の表はコードに持たず、
// ririca-assets.json の variantRules（元は script/variant-rules.json）を使う。
// 更新サーバーが知っている variant（最後の /check の結果）も候補に入れ、手元に無い variant は起動時に取得する。
// 判定の表（正規表現）は、/check で届いた署名付きの規則を確かめられればそれを、
// 無ければ今の版の ririca-assets.json のものを使う（/check の応答そのものは署名されていない）
function effectiveVariantRules(assets) {
	return variantRules() ?? assets?.variantRules;
}

// variant → 利用者に見せるサーバーの名前（「misskey.io 用のフォーク」の misskey.io）。表はシェルのコードに持たず、
// 規則と同じく ririca-assets.json の variantRules の { variant, label } の行（元は script/variant-rules.json の labels）と、
// /check で届いた署名付きの規則の同じ行を重ねて使う（ライブアップデートを始める前・Web でも同梱の表は使える）
function effectiveVariantLabels(assets) {
	return { ...variantLabelsFromRules(assets?.variantRules), ...variantServerLabels() };
}

// repositoryUrl（/api/meta の値）は、版の文字列で見分けられない fork（taiyme など）を見分けるのに使う（2026-12-07）。
// basedMisskeyVersion（/api/meta の値）は、CherryPick 系の独自の版（4.17.0 など）で近い本家の版を選ぶのに使う（2026-12-17）。
// 戻り値の variant は起動に使う variant、save は台帳に保存してよい variant（2026-12-18。OTA の catalog を得ていないときに、
// 規則が指したフォークを近い本家の版に書き換えて保存しないため。variant-reselect.js の variantToSave）
function recommendVariant(versionString, assets, repositoryUrl = null, basedMisskeyVersion = null) {
	const catalog = serverCatalog();
	const names = [...new Set([...Object.keys(assets?.variants ?? {}), ...Object.keys(catalog?.variants ?? {})])];
	const detail = recommendVariantDetail(versionString, effectiveVariantRules(assets), names, repositoryUrl, basedMisskeyVersion);
	if (detail.wanted != null) console.log(`[variant] ${detail.wanted} は選べる一覧に無いため ${detail.variant} で判定しました（catalog ${catalog != null ? 'あり' : 'なし'}）`);
	return { variant: detail.variant, save: variantToSave(detail, catalog != null) };
}

/**
 * 起動する variant を決める。手元のバンドルに無ければ、近い variant ですぐ開き、その variant を足した版を裏で取得する
 * （進み具合は System Message。取得し終えたら「今すぐ切り替える」、押さなければ裏に回ったときに切り替わる。2026-12-10）
 */
async function resolveBootVariant(assets, preferredVariant, serverVersion, instanceUrl) {
	const wanted = preferredVariant ?? assets.default;
	if (assets.variants[wanted] != null && await isVariantAvailable(wanted)) return wanted;
	const catalog = serverCatalog();
	const local = await availableVariants();
	const fallback = selectVariantByRules(serverVersion ?? catalog?.variants?.[wanted] ?? null, effectiveVariantRules(assets), local)
		?? (local.includes(assets.default) ? assets.default : local[0]);
	if (fallback == null) throw new Error('起動できるフォーク・バージョン（frontend variant）がありません');
	const labels = effectiveVariantLabels(assets);
	const subject = variantSubject(wanted, hostLabel(instanceUrl), labels);
	const meanwhile = fallbackScreenPhrase(fallback, labels);
	if (catalog?.variants?.[wanted] != null || assets.variants[wanted] != null) {
		startBackgroundFetch(`variant:${wanted}`, { subject, fallback: meanwhile }, (onProgress) => fetchMissingVariant(wanted, onProgress), { autoSwitchTo: wanted });
	} else if (preferredVariant != null) {
		window.setTimeout(() => showSystemToast(`${withParticle(subject, 'を')}用意できなかったため、代わりに${meanwhile}`), 1500);
	}
	return fallback;
}

/** 接続先の表示名（ホスト名。読めなければ null で、variantSubject がサーバーの名前の表か variant の名前を使う） */
function hostLabel(instanceUrl) {
	try { return new URL(instanceUrl).host; } catch { return null; }
}

// 裏で取得しているフォーク・バージョンと言語データ（同じものを 1 つのページで重ねて取らない）
const backgroundFetches = new Set();

/**
 * 手元に無い variant・言語データを裏でダウンロードし、進み具合を自動で消えない System Message に出す（2026-12-10）。
 * 途中経過は「システムメッセージ」の控えに残さず（record: false）、終わり（用意しました・取得できませんでした）だけ残す。
 * 文言は ota-progress-view.js、進み具合の読み方は ota-state.js の downloadStageOf
 * @param {string} key 重ねないための名前
 * @param {{ subject: string, fallback: string }} labels
 * @param {(onProgress: (progress: object) => void) => Promise<{ ok: boolean, bundle?: object }>} run
 * @param {{ autoSwitchTo?: string }} [options] autoSwitchTo: 取り終えたら、入力中の内容を失わないときだけ自動でその variant へ切り替える
 *   （2026-12-18。variant-auto-switch.js。言語データは今までどおりボタンで待つ）
 */
function startBackgroundFetch(key, labels, run, options = {}) {
	if (backgroundFetches.has(key)) return;
	backgroundFetches.add(key);
	const message = (stage, percent) => backgroundFetchMessage({ ...labels, stage, percent });
	const toast = showSystemToast(message('prepare'), { record: false, persistent: true });
	let last = '';
	const onProgress = (progress) => {
		const { stage, percent } = downloadStageOf(progress);
		const body = message(stage, percent);
		if (body === last) return;
		last = body;
		toast.setBody(body);
	};
	Promise.resolve()
		.then(() => run(onProgress))
		.catch(() => ({ ok: false }))
		.then(async (result) => {
			if (result?.ok === true && result.bundle != null) {
				if (typeof options.autoSwitchTo === 'string' && await tryAutoSwitch(result.bundle, options.autoSwitchTo, message, toast)) return;
				const body = message('ready');
				recordSystemMessage(localStorage, body);
				toast.setBody(body);
				toast.setActions([
					{
						label: '今すぐ切り替える',
						onClick: () => {
							switchToBundle(result.bundle).catch((error) => showSystemToast(`切り替えられませんでした: ${String(error?.message ?? error)}`));
						},
					},
					{ label: 'あとで', secondary: true, onClick: () => {} },
				]);
			} else {
				const body = message('failed');
				recordSystemMessage(localStorage, body);
				toast.setBody(body);
				toast.setActions([{ label: '閉じる', secondary: true, onClick: () => {} }]);
			}
		})
		.finally(() => backgroundFetches.delete(key));
}

// 送信の途中（Misskey の API は読み込みも POST）だけが理由なら、終わるのを少し待って見直す（0.5 秒ごとに 10 回まで）
const AUTO_SWITCH_SEND_WAIT_MS = 500;
const AUTO_SWITCH_SEND_WAIT_TRIES = 10;

/** 自動で切り替えない理由（variant-auto-switch.js の switchBlockers） */
function autoSwitchBlockers(key) {
	return switchBlockers({
		onMisskeyScreen: variantScreenShown,
		alreadyTried: autoSwitchTried(sessionStorage, key),
		sending: sendingRequests.count(),
		...snapshotForSwitch(document, location),
	});
}

/**
 * 裏で取り終えたフォーク・バージョンへ、利用者の操作を待たずに切り替える（ページの読み直し。2026-12-18）。
 * タイムライン（`/`）以外を出しているとき、入力中・入力欄に文字がある・投稿フォームに添付やアップロード中のファイルがある・
 * ダイアログやメニューが開いている・動画を再生している・送信の途中のとき、Misskey の画面を描く前、
 * このセッションで同じ切り替えをもう試したときは切り替えずに false を返す（呼び出し側が「今すぐ切り替える」のボタンを出す）。
 * 読み直す前は「…に切り替えています」（控えに残さない）、「…に切り替えました」は読み直したあとに一度だけ System Message で出して控えに残す
 * （bootApp の takePendingSwitchNotice）
 * @param {(stage: string) => string} message backgroundFetchMessage の段階ごとの本文
 * @returns {Promise<boolean>} 切り替えを始めたか
 */
async function tryAutoSwitch(bundle, variantName, message, toast) {
	const key = autoSwitchKey(bundle, variantName);
	let blockers = autoSwitchBlockers(key);
	for (let i = 0; i < AUTO_SWITCH_SEND_WAIT_TRIES && onlyWaitingForSend(blockers); i++) {
		await new Promise((resolve) => window.setTimeout(resolve, AUTO_SWITCH_SEND_WAIT_MS));
		blockers = autoSwitchBlockers(key);
	}
	if (blockers.length > 0) {
		console.log(`[variant] ${variantName} へ自動では切り替えません（${blockers.join(', ')}）`);
		return false;
	}
	markAutoSwitch(sessionStorage, key);
	savePendingSwitchNotice(localStorage, message('switched'), variantName);
	toast.setBody(message('switching'));
	toast.setActions([]);
	switchToBundle(bundle).catch((error) => {
		clearPendingSwitchNotice(localStorage);
		toast.setBody(`切り替えられませんでした: ${String(error?.message ?? error)}`);
		toast.setActions([
			{
				label: 'もう一度切り替える',
				onClick: () => {
					switchToBundle(bundle).catch((retryError) => showSystemToast(`切り替えられませんでした: ${String(retryError?.message ?? retryError)}`));
				},
			},
			{ label: '閉じる', secondary: true, onClick: () => {} },
		]);
	});
	return true;
}

const LANG_FETCH_ATTEMPT_KEY = 'ririca:langFetchAttempt';

/**
 * 起動先の言語データがこのバンドルにあるか確かめる。
 * - 使う言語を記録し、他 variant を取得するときもあらかじめ一緒に取れるようにする
 * - 手元に無ければ、代わりの言語（ja-KS なら ja-JP など。pickFallbackLang）ですぐ開き、その言語を足した版を裏で取得する
 *   （進み具合は System Message。取得し終えたら「今すぐ切り替える」。2026-12-10 から起動を待たせない）
 * - 同一セッションで同じ版・同じ言語の取得は 1 回までに制限してループを防ぐ
 * - 本来の希望言語は ririca:wantedLangs へ保留し、言語データがそろった版で開いたときに戻す
 */
async function ensureBootLang(instanceUrl, variantName, variant) {
	const { wantedLang, fromDeferred } = resolveDesiredBootLang({
		storage: localStorage,
		instanceUrl,
		navigatorLang: navigator.language,
		supportedLangs: variant?.langs,
	});
	markLangUsed(wantedLang);
	if (await isVariantLangAvailable(variantName, wantedLang, variant)) {
		// 確かめた言語を boot.js にそのまま使わせる（fork の boot.js は lang が無いときの決め方が違うことがある。langToPin）
		const pin = langToPin(localStorage.getItem('lang'), wantedLang);
		if (pin != null) {
			try { localStorage.setItem('lang', pin); } catch { /* 続行 */ }
		}
		if (fromDeferred) clearDeferredWantedLang(localStorage, instanceUrl);
		return wantedLang;
	}
	const available = await availableVariantLangs(variantName, variant);
	const fallback = pickFallbackLang(wantedLang, available);
	const currentBundle = await bundleInfo().catch(() => ({ version: 'unknown' }));
	const attemptKey = `${currentBundle.version ?? 'unknown'}|${variantName}|${wantedLang}`;
	let alreadyTried = false;
	try { alreadyTried = sessionStorage.getItem(LANG_FETCH_ATTEMPT_KEY) === attemptKey; } catch { alreadyTried = false; }
	const wantedName = langDisplayName(wantedLang);
	const meanwhile = fallbackLangPhrase(fallback != null && fallback !== wantedLang ? fallback : null);
	if (!alreadyTried) {
		try { sessionStorage.setItem(LANG_FETCH_ATTEMPT_KEY, attemptKey); } catch { /* 続行 */ }
		startBackgroundFetch(`lang:${variantName}:${wantedLang}`, { subject: `${wantedName}の言語データ`, fallback: meanwhile }, (onProgress) => fetchMissingLang(variantName, wantedLang, onProgress));
	}
	if (fallback != null && fallback !== wantedLang) {
		saveDeferredWantedLang(localStorage, instanceUrl, wantedLang, fallback);
		try { localStorage.setItem('lang', fallback); } catch { /* 保存できなくても続ける */ }
		if (alreadyTried && !backgroundFetches.has(`lang:${variantName}:${wantedLang}`)) {
			window.setTimeout(() => showSystemToast(`${wantedName}の言語データを用意できなかったため、代わりに${meanwhile}。通信できるところで開き直すと、もう一度ダウンロードします`), 1500);
		}
		return fallback;
	}
	return wantedLang;
}

// サーバーの版と、起動した同梱 variant の元の版が食い違っていたらシステムトーストで知らせる
// （オーナー要望 2026-12-02）。variant の版は「元の版-ririca.N」なので -ririca 以降を外して比べる
// （旧ビルドの「-ririca.N-<flavor>」も同様に外れる）。食い違いが続く間は毎回出さず、
// サーバーごとに「サーバーの版 | variant@版」の組が変わったときだけ出す
function notifyVersionMismatch(instanceUrl, serverVersion, variantName, variantVersion) {
	if (typeof serverVersion !== 'string' || serverVersion === '' || typeof variantVersion !== 'string') return;
	const bundledBase = variantBaseVersion(variantVersion);
	// コミットのハッシュの有無や misskey.io の io / mhq の名前の違いは同じ版とみなす
	if (sameServerVersion(serverVersion, bundledBase)) return;
	const shownKey = `${serverVersion}|${variantName}@${variantVersion}`;
	let shown = {};
	try { shown = JSON.parse(localStorage.getItem(VERSION_MISMATCH_SHOWN_KEY) ?? '{}') ?? {}; } catch { shown = {}; }
	if (shown[instanceUrl] === shownKey) return;
	// 「同梱」とは書かない（ライブアップデートで届いた variant でも出るため。2026-12-05、同梱に戻ったと誤解された）
	showSystemToast(`サーバー（${serverVersion}）とバージョンが一致しません。アプリの ${variantName}（${bundledBase}）で動作しています`);
	// エラー報告がオンなら Sentry にも送る（同梱を足すべきバージョンの把握用。オフなら何もしない）。
	// 更新サーバーの catalog を確かめてから決め、OTA でサーバーの版に合う variant が取れるなら送らない
	// （新しく入れた直後・OTA を取り込む前の端末の報告を除く。2026-12-07、MISSRIRICA-33。判定は version-mismatch.js）
	startErrorReporting().then(async (mod) => {
		if (mod == null) return;
		await refreshCatalog({ timeoutMs: 5000 }).catch(() => false);
		const covering = catalogVariantFor(serverCatalog(), serverVersion, sameServerVersion);
		if (covering != null) {
			console.log(`[variant] ${serverVersion} は OTA の ${covering} で取れるため、版の不一致を報告しません`);
			return;
		}
		let host = instanceUrl;
		try { host = new URL(instanceUrl).host; } catch { /* そのまま */ }
		mod.reportVersionMismatch({ serverVersion, host, variant: variantName, variantVersion });
	});
	shown[instanceUrl] = shownKey;
	try { localStorage.setItem(VERSION_MISMATCH_SHOWN_KEY, JSON.stringify(shown)); } catch { /* 保存できなくても続ける */ }
}

// 接続先の /api/meta から version を引いて推奨 variant を返す（失敗時は null = 既定に任せる）。戻り値は recommendVariant と同じ形
async function detectVariant(instanceUrl, assets) {
	// 初回ログインでも同梱に無い fork を選べるよう、OTA カタログ更新（最大 5 秒）と /api/meta を並列に待つ
	const metaPromise = shellPost({
		url: `${instanceUrl}/api/meta`, body: { detail: false }, timeoutMs: 10_000, label: 'サーバー情報の取得（/api/meta）',
	}).catch(() => null);
	const [, metaResult] = await Promise.all([
		refreshCatalog({ timeoutMs: 5000 }).catch(() => false),
		metaPromise,
	]);
	if (metaResult == null || metaResult.status < 200 || metaResult.status >= 300) return null;
	// 戻り値は { variant（起動に使う）, save（台帳に保存してよい。null なら保存せず次の起動で判定し直す） }
	return recommendVariant(metaResult.json?.version, assets, metaResult.json?.repositoryUrl, metaResult.json?.basedMisskeyVersion);
}

// ---- インスタンス別ストレージ分離・起動エラー詳細整形は ./storage-profile.js / ./failure-format.js へ分離 ----

// 直前の通信の記録（API の失敗が起動エラーの原因になることが多い）。パス・ステータス・
// 失敗時のエラーコードだけを残し、本文（トークンを含む）と URL のクエリは残さない
const recentFetches = [];

// 接続先への通信が丸ごと失敗したとき（TypeError: Failed to fetch / Load failed）、同じサーバーへネイティブ
// （CapacitorHttp、CORS の外側）で /api/meta を 1 回だけ問い合わせ、応答の手がかりを「直前の通信」に残す。
// Android の一部の端末で misskey.io の API が全部失敗し、起動できない報告が続いた（Sentry MISSRIRICA-15・S・7・M）。
// WebView からは失敗の理由が見えないので、前段（Cloudflare のチャレンジなど）か CORS かをこれで見分ける。
// 起動エラーの報告（installBootErrorRescue）は、走っている診断を少し待ってから送る
const originProbes = new Map();
const probeResults = []; // 診断の結果の文字列（DNS 解決の失敗の判定に使う。boot-network.js の isDnsFailureText）

// variant の起動（installBootErrorRescue）以後の API 呼び出しの記録（{ origin, path, outcome }）。
// 「接続先の API が全部通信の失敗」かを見るために使う（boot-network.js の allApiFailedByNetwork）。
// 起動の前（Riricaメニュー）の呼び出しは混ぜないよう、起動を始めるまでは null
let bootApiRecords = null;
// ページの読み込みから、接続先の API（別オリジンの /api/…）が 2xx を返したことがあるか。
// Sentry の報告で、一度もつながっていない間の通信の失敗を送らない判定に使う（noise-filter.js の shouldDropNetworkFailureBeforeFirstApi）
let apiSucceededOnce = false;
function markApiSuccess(url, status) {
	if (apiSucceededOnce || !(status >= 200 && status < 300)) return;
	try {
		const u = new URL(url, location.href);
		if (u.origin !== location.origin && u.pathname.startsWith('/api/')) apiSucceededOnce = true;
	} catch { /* 解釈できない宛先は数えない */ }
}
/** Sentry（entry.js の initSentry）に渡す、Misskey の画面の起動を始めたか・API が 1 件でも成功したか */
function bootApiState() {
	return { booting: bootApiRecords != null, apiSucceeded: apiSucceededOnce };
}
// 診断で画面（WebView）から /api/meta を取り直すときに使う、記録の包みが付く前の fetch（bootApiRecords に混ぜない）
const unrecordedFetch = window.fetch.bind(window);
/** 画面（WebView）の fetch で同じ /api/meta が取れるか（isCorsMissingProbeText の web=）。2xx のときだけ確かめる */
async function webMetaCheck(origin, status) {
	if (!(status >= 200 && status < 300)) return '';
	try {
		await unrecordedFetch(`${origin}/api/meta`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ detail: false }),
			signal: AbortSignal.timeout(8_000),
		});
		return ' web=ok';
	} catch (error) {
		return error?.name === 'TimeoutError' || error?.name === 'AbortError' ? ' web=timeout' : ' web=blocked';
	}
}
function probeOriginNatively(origin) {
	if (originProbes.has(origin)) return;
	const cap = window.Capacitor;
	const http = cap?.Plugins?.CapacitorHttp;
	if (http == null || cap?.getPlatform?.() === 'web') return;
	let host = origin;
	try { host = new URL(origin).host; } catch { /* そのまま */ }
	const probe = userAgentHeader()
		.then((headers) => http.request({
			url: `${origin}/api/meta`,
			method: 'POST',
			headers: { ...headers, 'Content-Type': 'application/json', Origin: location.origin },
			data: { detail: false },
			connectTimeout: 8_000,
			readTimeout: 8_000,
		}))
		.then(async (res) => describeProbeResponse(host, res) + await webMetaCheck(origin, res?.status), (error) => `診断 ${host}（ネイティブ）→ 失敗 ${error?.message ?? String(error)}`)
		.then((line) => {
			recentFetches.push(line);
			if (recentFetches.length > 12) recentFetches.shift();
			probeResults.push(line);
		});
	originProbes.set(origin, probe);
}

// MiAuth のアカウントで API が PERMISSION_DENIED を返したら、ログインし直すと権限が付くことを一度だけ知らせる
// （permission-hint.js。開いているアカウントは bootApp が setAccount で渡す）
const permissionHint = createPermissionHint();

{
	const originalFetch = window.fetch.bind(window);
	window.fetch = async (input, init) => {
		const started = Date.now();
		let label = '';
		let record = null;
		let requestUrl = '';
		try {
			const u = new URL(typeof input === 'string' ? input : input?.url ?? String(input), location.href);
			requestUrl = u.href;
			label = `${init?.method ?? input?.method ?? 'GET'} ${u.host}${u.pathname}`;
			if (bootApiRecords != null && bootApiRecords.length < 200) {
				record = { origin: u.origin, path: u.pathname, outcome: 'pending' };
				bootApiRecords.push(record);
			}
			// 別オリジン（接続先サーバー）への Cookie 付き通信は Cookie なしにする。
			// io（MisskeyIO）の frontend は API を credentials: 'include' で呼ぶが、サーバーの CORS は
			// Access-Control-Allow-Origin: * で Allow-Credentials を返さないため、別オリジンの
			// MissRirica からは WebView が全部止める（TypeError: Load failed。2026-12-03 Sentry
			// MISSRIRICA-7）。Misskey の API はトークンで認証するので Cookie は要らない
			// （判定は cross-origin-credentials.js。XHR の包みも同じ判定を使う）
			if (init?.credentials === 'include' && isCrossOrigin(u.href, location.href)) {
				init = { ...init, credentials: 'omit' };
			}
		} catch { label = 'fetch'; }
		// 送信の途中は自動でフォーク・バージョンを切り替えない（GET 以外を数える。variant-auto-switch.js）
		let method = 'GET';
		try { method = init?.method ?? input?.method ?? 'GET'; } catch { /* 読めなければ GET とみなす */ }
		const endSending = sendingRequests.begin(method);
		try {
			let res = await originalFetch(input, init);
			// GET を受け付けないサーバー（405）でも絵文字の一覧は POST で取り直す（emojis-fallback.js）
			if (res.status === 405) {
				const retry = emojisPostFallback(requestUrl, init, location.href);
				if (retry != null) {
					try { res = await originalFetch(retry.url, retry.init); } catch { /* 元の 405 を返す */ }
				}
			}
			if (record != null) record.outcome = 'response';
			markApiSuccess(requestUrl, res.status);
			let extra = '';
			if (!res.ok) {
				try {
					const body = await res.clone().json();
					const err = body?.error;
					if (err != null) extra = ` code=${err.code ?? ''} id=${err.id ?? ''}`;
					if (permissionHint.shouldShow({ url: requestUrl, status: res.status, errorCode: err?.code })) {
						showSystemToast(PERMISSION_HINT_MESSAGE);
					}
				} catch { /* JSON でない */ }
			}
			recentFetches.push(`${label} → ${res.status} (${Date.now() - started}ms)${extra}`);
			if (recentFetches.length > 12) recentFetches.shift();
			return res;
		} catch (error) {
			if (record != null) record.outcome = isNetworkFetchError(error) ? 'network' : 'error';
			recentFetches.push(`${label} → 失敗 ${error?.name ?? ''}: ${error?.message ?? ''}`);
			if (recentFetches.length > 12) recentFetches.shift();
			if (error?.name === 'TypeError' || isNetworkFetchError(error)) {
				try {
					const u = new URL(typeof input === 'string' ? input : input?.url ?? String(input), location.href);
					if (u.origin !== location.origin) probeOriginNatively(u.origin);
				} catch { /* 診断できなくても元のエラーを投げる */ }
			}
			// 絵文字の一覧の GET が通信の段階で失敗したら POST で取り直す（emojis-fallback.js。
			// nginx が GET を作り置きのファイルで返して CORS が付かないサーバーがある）。取り直しも失敗したら元のエラーを投げる
			const retry = isNetworkFetchError(error) || error?.name === 'TypeError'
				? emojisPostFallback(requestUrl, init, location.href)
				: null;
			if (retry != null) {
				try {
					const res = await originalFetch(retry.url, retry.init);
					if (record != null) record.outcome = 'response';
					markApiSuccess(retry.url, res.status);
					recentFetches.push(`POST ${label.replace(/^\S+ /, '')}（GET の失敗から取り直し） → ${res.status}`);
					if (recentFetches.length > 12) recentFetches.shift();
					return res;
				} catch { /* 取り直しも失敗したら元のエラーを投げる */ }
			}
			throw error;
		} finally {
			endSending();
		}
	};
}

// XMLHttpRequest にも同じ手当てをする（2026-12-06）。io の frontend はファイルのアップロード
// （utility/drive.ts の uploadFile。進み具合を出すため XHR）を withCredentials = true で接続先の
// /api/drive/files/create へ送る。misskey.io は ACAO * で Allow-Credentials を返さないので WebView が応答を捨て、
// io の uploadFile は onerror を持たないため、投稿フォームのアップロードが完了しないまま止まっていた
// （共有シートのアップロードはネイティブの RiricaShare.uploadShareFile なので影響なし）。
// XHR は fetch の包みを通らないので、send の直前に別オリジン宛ての withCredentials を外す。
// あわせて通信の記録（診断・救済画面・Sentry の報告）にも XHR の結果を残す
{
	const proto = window.XMLHttpRequest?.prototype;
	if (proto != null) {
		const originalOpen = proto.open;
		const originalSend = proto.send;
		const requests = new WeakMap();
		const record = (line) => {
			recentFetches.push(line);
			if (recentFetches.length > 12) recentFetches.shift();
		};
		proto.open = function (method, url, ...rest) {
			try { requests.set(this, { method: String(method ?? 'GET').toUpperCase(), url: String(url) }); } catch { /* 記録できなくても開く */ }
			return originalOpen.call(this, method, url, ...rest);
		};
		proto.send = function (body) {
			const req = requests.get(this);
			if (req != null) {
				let label = `XHR ${req.method}`;
				let target = null;
				try {
					target = new URL(req.url, location.href);
					label = `XHR ${req.method} ${target.host}${target.pathname}`;
				} catch { /* 解釈できない宛先は WebView に任せる */ }
				try {
					if (this.withCredentials && isCrossOrigin(req.url, location.href)) this.withCredentials = false;
				} catch { /* 外せなくても送る */ }
				const started = Date.now();
				this.addEventListener('load', () => {
					record(`${label} → ${this.status} (${Date.now() - started}ms)`);
					if (target != null) markApiSuccess(target.href, this.status);
				}, { once: true });
				this.addEventListener('error', () => {
					record(`${label} → 失敗 (XHR error, ${Date.now() - started}ms)`);
					if (target != null && isCrossOrigin(target.href, location.href)) {
						try { probeOriginNatively(target.origin); } catch { /* 診断できなくてもよい */ }
					}
				}, { once: true });
			}
			// 送信の途中は自動でフォーク・バージョンを切り替えない（GET 以外を数える。ファイルのアップロードなど。variant-auto-switch.js）
			const endSending = sendingRequests.begin(req?.method ?? 'GET');
			this.addEventListener('loadend', endSending, { once: true });
			try {
				return originalSend.call(this, body);
			} catch (error) {
				endSending();
				throw error;
			}
		};
	}
}
// 接続先のサーバーの管理者が設定したトラッキング（Google Analytics など）を、アプリの中では動かさない（tracker-block.js。2026-12-17 オーナー指示）。
// /api/meta の応答から解析・Sentry の設定を外し、既知の送り先（googletagmanager.com など）への読み込みと送信を止める。
// fetch と XHR の包み（上）の外側に付ける。boot.js より前（このモジュールの読み込み時）に入れる。
// パンくずは種類と送り先のホストごとに 1 回だけ（URL のクエリなど、個人を特定できる情報は残さない）
// サーバーの Sentry（sentryForFrontend）の送信は、SDK が包みの外の素の fetch を使うのでここでは止まらない。meta から設定を外して初期化させないことで止める
{
	const trackerBreadcrumbs = new Set();
	try {
		installTrackerBlock(window, ({ kind, host }) => {
			const key = `${kind} ${host}`;
			if (trackerBreadcrumbs.has(key)) return;
			trackerBreadcrumbs.add(key);
			startErrorReporting().then((mod) => mod?.addShellBreadcrumb?.({
				category: 'tracker',
				level: 'info',
				message: 'サーバーの設定したトラッキングの読み込み・送信を止めた',
				data: { kind, host },
			})).catch(() => {});
		});
	} catch (error) {
		console.warn('[tracker] トラッキングを止める包みを入れられませんでした', error);
	}
}
// iOS で Misskey の効果音がほかのアプリの音楽を止めないよう、音の種類を 'ambient' にする（audio-session.js。2026-12-16 利用者の報告）。
// boot.js より前（効果音の AudioContext が作られる前）に入れる
try {
	installAmbientAudioSession(window.navigator, document, window);
} catch (error) {
	console.warn('[audio] 音の種類を設定できませんでした', error);
}


// IndexedDB の代わりに localStorage に書く控え（idbfallback::）は書かない（2026-12-16、MISSRIRICA-6S・6R。オーナー判断で容量超過のときだけでなく
// 常に。理由と判定は storage-full.js の shouldDropFallbackWrite）。Misskey の画面の custom-emojis.ts は await しないまま
// `set('emojis', …)`（3.5MB になるサーバーもある）を呼び、容量超過で投げると boot.js が unhandledrejection で起動失敗にしていた。
// 控えが残らないだけで、画面はメモリ上の値で動く。boot.js を差し込む前（このモジュールの読み込み時）に包む。
// fallbackWritesDropped は省いた回数と累計の大きさ（救済画面の詳細に使う）。
// それでも起動できない形（ほかのキーの書き込みが、前に残った控えのせいで容量超過になる）は、noteBootStorageFull の読み直しが受け持つ
const fallbackWritesDropped = { count: 0, chars: 0 };
const fallbackDropBreadcrumbKeys = new Set();
try {
	wrapStorageSetItemForFallback(window.Storage?.prototype, () => window.localStorage, ({ key, chars, removed }) => {
		fallbackWritesDropped.count += 1;
		fallbackWritesDropped.chars += chars;
		// パンくずはキーごとに 1 回だけ（絵文字の一覧の更新のたびに積まない）
		if (fallbackDropBreadcrumbKeys.has(key)) return;
		fallbackDropBreadcrumbKeys.add(key);
		console.warn(`[storage] IndexedDB が使えず ${key} を localStorage に書こうとしたため、控えを残さずに続けます`);
		startErrorReporting().then((mod) => mod?.addShellBreadcrumb?.({
			category: 'storage',
			level: 'warning',
			message: 'IndexedDB が使えず idbfallback:: の控えを localStorage に書こうとした。書かずに続ける',
			data: { key, kb: Math.round((chars * 2) / 1024), removedOld: removed },
		})).catch(() => {});
	});
} catch (error) {
	console.warn('[storage] setItem を包めませんでした', error);
}

// Misskey の画面の `localStorage.clear()`（signout.ts。設定のログアウト・起動時に使用中のアカウントが削除・凍結と判定されたとき・
// トークンの再生成など）で、台帳（ririca:accounts）・ほかのサーバーの退避（ririca:profile:<url>）などシェルのキーまで消えないよう、
// clear を包んで ririca:* を残す（2026-12-26。判定は storage-clear.js）。boot.js を差し込む前に包む。
// ログアウトのあとは Riricaメニューに戻す。台帳のアカウントはそのまま残す（台帳から消すのは Riricaメニューの操作だけ）:
// - 使用中のアカウント（ririca:activeAccountId）を外す。signout() は clear のあと IndexedDB の削除などを待ってから読み直すので、
//   その間にストリームの更新で account が書き戻されると、エントリポイントの signedOutInApp（account が消えたか）だけでは
//   ログアウトを見分けられず、台帳のトークンで開き直してしまうため
// - 今のサーバーの退避（ririca:profile:<ririca:lastBootOrigin>）も消す。前に別のサーバーへ切り替えたときの frontend のキー
//   （ログアウト前の account を含む）が入っており、以前の clear で消えていたもの
// 包めない環境（Storage.prototype を差し替えられない）では、今までどおり全部消える
try {
	const wrapped = wrapStorageClearKeepingShellKeys(window.Storage?.prototype, () => window.localStorage, ({ removed, kept, fallback }) => {
		localStorage.removeItem(ACTIVE_KEY);
		const bootOrigin = localStorage.getItem(LAST_BOOT_KEY);
		if (bootOrigin != null) localStorage.removeItem(PROFILE_PREFIX + bootOrigin);
		console.warn(`[storage] Misskey の画面が localStorage を消そうとしたため、シェルのキー ${kept} 件を残して ${removed} 件を消しました${fallback ? '（全部消してから書き戻した）' : ''}`);
	});
	if (!wrapped) console.warn('[storage] clear を包めませんでした（clear が無いか、すでに包まれています）');
} catch (error) {
	console.warn('[storage] clear を包めませんでした', error);
}

/** boot 中に捕まえた失敗の記録（救済画面と Sentry 報告に使う。起動完了後にリスナーを外す） */
const bootFailures = [];
// 同じ失敗の元の値（裏での起動の一時的な失敗かの判定に使う。boot-network.js の decideBootInterrupted）。
// 記録しきれなかったら bootFailureOverflow を立てる（見ていない失敗があるので、一時的な失敗とはみなさない）
const BOOT_FAILURE_REASONS_MAX = 20;
const bootFailureReasons = [];
let bootFailureOverflow = false;
const noteBootFailureReason = (kind, reason) => {
	if (bootFailureReasons.length < BOOT_FAILURE_REASONS_MAX) bootFailureReasons.push({ kind, reason });
	else bootFailureOverflow = true;
};
const onBootRejection = (e) => {
	noteBootStorageFull(e.reason);
	noteBootFailureReason('promise', e.reason);
	if (bootFailures.length < 6) bootFailures.push(`[promise] ${describeFailure(e.reason)}`);
};
const onBootError = (e) => {
	noteBootStorageFull(e.error);
	if (e.message == null) return;
	noteBootFailureReason('error', e.error ?? null);
	if (bootFailures.length >= 6) return;
	bootFailures.push(`[error] ${e.message} @ ${(e.filename ?? '').split('/').pop()}:${e.lineno ?? ''}:${e.colno ?? ''}\n${describeFailure(e.error)}`);
};
window.addEventListener('unhandledrejection', onBootRejection);
window.addEventListener('error', onBootError);

/** 起動エラー監視（installBootErrorRescue）の解除関数。正常マウント後に呼んで永久 MutationObserver を防ぐ */
let teardownBootErrorRescue = null;

// 起動中の localStorage の容量超過（2026-12-16、MISSRIRICA-6S・6R。判定とループの防ぎ方は storage-full.js）。
// IndexedDB が使えず、Misskey の画面が localStorage（idbfallback::）に逃げて書ききれなかったもの。
// bootQuotaExceeded は起動中に容量超過があったか、bootQuotaFallback はそのときの idbfallback:: のキーの件数と大きさ、
// storageFullReloadScheduled はこのページで読み直しを決めたか（決めたら救済画面と報告を出さない）
let bootQuotaExceeded = false;
let bootQuotaFallback = null;
let storageFullReloadScheduled = false;
// この起動が、容量超過で読み直したあとか（installBootErrorRescue が sessionStorage の印から決める）
let afterStorageFullReload = false;
// 起動中の容量超過で、退避（ririca:profile:<url>）から idbfallback:: のキーを外したか・外した退避の数
let bootProfilesStripped = false;
let bootStrippedProfiles = 0;

/**
 * 起動中の失敗が容量超過なら記録し、IndexedDB の代わりに localStorage に書いた形跡（idbfallback:: のキー）があれば、
 * そのキーを消して一度だけ読み直す（前面にいなければ、前面に戻ってから）。以前の版のシェルが退避（ririca:profile:<url>）に
 * 入れた idbfallback:: のキーも外し、外せたときも読み直す。Misskey の画面の起動中（installBootErrorRescue の監視がある間）だけ
 * 読み直す。読み直したばかりなのにまた出たら読み直さず、救済画面と報告（原因 storage-full）に任せる（判定は storage-full.js の decideBootStorageFull）
 *
 * 控え（idbfallback::）そのものの書き込みの容量超過は、setItem の包み（wrapStorageSetItemForFallback）が例外にしないので、ここには来ない。
 * それでもこの読み直しを残すのは、前の起動で残った大きな控えが容量を埋め、ほかのキー（instance・account・設定など）の書き込みが
 * 容量超過になる形と、包みが効かない環境（Storage.prototype を差し替えられない・ほかのコードが先に setItem を握った）の予備のため
 *
 * Sentry との順序: このリスナー（onBootRejection）はモジュールの読み込み時に付け、Sentry のグローバルハンドラは
 * startErrorReporting で後から付くので、同じ unhandledrejection ではこちらが先に動き、sessionStorage の印を書いてから
 * Sentry の beforeSend（shape-event.js の reloadDecidedOnThisPage）が見る。Sentry を先に初期化するように変えるときは、この前提が崩れる
 */
function noteBootStorageFull(error) {
	if (!isQuotaExceededError(error)) return;
	bootQuotaExceeded = true;
	// 最初の容量超過のあとに idbfallback:: のキーが書かれることもあるので、まだ 0 件なら数え直す
	if (bootQuotaFallback == null || bootQuotaFallback.count === 0) bootQuotaFallback = measureIdbFallbackKeys(localStorage);
	const booting = teardownBootErrorRescue != null;
	// 退避の掃除は空きを作るだけで害がないので、起動中の容量超過では読み直すかどうかに関わらず行う
	if (booting && !bootProfilesStripped) {
		bootProfilesStripped = true;
		bootStrippedProfiles = stripIdbFallbackFromProfiles(localStorage);
	}
	const decision = decideBootStorageFull({
		booting,
		scheduled: storageFullReloadScheduled,
		fallbackCount: bootQuotaFallback.count,
		strippedProfiles: bootStrippedProfiles,
		now: Date.now(),
		lastReloadAt: readLastStorageFullReload(sessionStorage),
		pageStartedAt: window.performance?.timeOrigin ?? 0,
	});
	if (decision === 'give-up') console.warn('[storage] localStorage の容量超過で起動できませんでしたが、読み直した直後のため読み直しません');
	if (decision === 'reload') scheduleStorageFullReload();
}

function scheduleStorageFullReload() {
	storageFullReloadScheduled = true;
	const mark = () => {
		try { sessionStorage.setItem(STORAGE_FULL_RELOAD_KEY, String(Date.now())); } catch { /* 残せなくても読み直す */ }
	};
	// 決めた時点で残す（このページで続けて出た容量超過のエラーも Sentry に送らないため。shape-event.js）
	mark();
	// 今すぐ消して空きを作る（裏にいる間にまた書かれても、読み直す直前にもう一度消す）。
	// 退避（ririca:profile:<url>）からは noteBootStorageFull で外してある
	const removed = removeIdbFallbackKeys(localStorage);
	const strippedProfiles = bootStrippedProfiles;
	console.warn(`[storage] localStorage の容量超過で起動できなかったため、idbfallback:: のキー ${removed.count} 件を消して読み直します`);
	startErrorReporting().then((mod) => mod?.addShellBreadcrumb?.({
		category: 'storage',
		level: 'warning',
		message: '起動中の localStorage の容量超過（IndexedDB が使えない）。idbfallback:: のキーを消して読み直す',
		data: { removed: removed.count, removedKb: Math.round((removed.chars * 2) / 1024), strippedProfiles, visible: document.visibilityState === 'visible' },
	})).catch(() => {});
	// 端末の状態（裏で起動して IndexedDB が使えなかった）によるもので、この版（ライブアップデートの版）の不具合ではない。
	// 成功にして、前の版への巻き戻しを防ぐ（showNetworkWait と同じ）。ここに来るのは idbfallback:: のキーが実在する
	// （Misskey の画面が IndexedDB の代わりに localStorage を使った）か、退避から外せたときだけ
	confirmAppReady();
	let reloading = false;
	const reload = () => {
		if (reloading) return;
		reloading = true;
		mark();
		removeIdbFallbackKeys(localStorage);
		location.reload();
	};
	if (document.visibilityState === 'visible') {
		reload();
		return;
	}
	// 前面に戻った直後は IndexedDB の再開が少し遅れることがあるので、1 秒おいてから読み直す（showNetworkWait と同じ）
	const onVisible = () => {
		if (document.visibilityState !== 'visible') return;
		window.setTimeout(() => {
			if (document.visibilityState === 'visible') reload();
		}, 1000);
	};
	document.addEventListener('visibilitychange', onVisible);
	try { window.Capacitor?.Plugins?.App?.addListener?.('resume', onVisible); } catch { /* visibilitychange で拾う */ }
}
function releaseBootWatchers() {
	teardownBootErrorRescue?.();
	teardownBootErrorRescue = null;
	window.removeEventListener('unhandledrejection', onBootRejection);
	window.removeEventListener('error', onBootError);
}

/**
 * variant の画面の描画先（本家と fork は #misskey_app、CherryPick 系は #cherrypick_app）に中身ができたか（2026-12-17）
 */
function isAppMounted() {
	return APP_MOUNT_IDS.some((id) => (document.getElementById(id)?.childElementCount ?? 0) > 0);
}

/**
 * variant の画面が描画先（isAppMounted）に描かれたら confirmAppReady() を呼ぶ。
 * 12 秒たっても描かれないときは、起動の失敗の印（JS のエラー・boot.js のエラー表示・tempura 型の [FAILED] 表示）が
 * 無ければ通信待ちとみなして成功にする。印があれば成功にせず、ライブアップデートの版ならプラグインが
 * appReadyTimeout（20 秒）で前の版へ戻す。同梱の版では何も起きない（boot.js がエラーを出していれば救済画面のボタンで抜ける）
 */
function confirmWhenMounted() {
	const mounted = isAppMounted;
	// 描かれたら、裏で取ったフォーク・バージョンへ自動で切り替えてよい（variant-auto-switch.js。描く前の読み直しは起動の途中を壊すため）
	const onMounted = () => {
		variantScreenShown = true;
		releaseBootWatchers();
		confirmAppReady();
	};
	if (mounted()) {
		onMounted();
		return;
	}
	let timer = null;
	const observer = new MutationObserver(() => {
		if (!mounted()) return;
		observer.disconnect();
		window.clearTimeout(timer);
		onMounted();
	});
	observer.observe(document.body, { childList: true, subtree: true });
	timer = window.setTimeout(() => {
		observer.disconnect();
		if (mounted()) {
			onMounted();
			return;
		}
		const failed = bootFailures.length > 0 || document.getElementById('errorInfo') != null
			|| /\[FAILED\]/.test(document.body?.innerText ?? '');
		if (failed) console.log('[ota] 画面を描けなかったため、この版を成功にしません');
		else confirmAppReady();
	}, 12_000);
}

/**
 * IndexedDB のサーバーとの接続が切れたら（WebKit の「Connection to Indexed Database server lost」）、一度だけ自動で読み直す
 * （2026-12-06、MISSRIRICA-2T。判定とループの防ぎ方は idb-lost.js）。前面にいなければ前面に戻ったときに読み直す。
 * Riricaメニューを出しているときは、読み直したあともメニューに戻す
 */
function installIdbLostReload() {
	let scheduled = false;
	const handle = (error) => {
		if (scheduled || !isIdbConnectionLost(error)) return;
		const pageStartedAt = window.performance?.timeOrigin ?? 0;
		const decision = decideIdbLost({ now: Date.now(), lastReloadAt: readLastIdbReload(sessionStorage), pageStartedAt });
		if (decision !== 'reload') {
			// 読み直したばかりなのにまた出た。読み直さない（Sentry には送られる）
			console.warn('[idb] IndexedDB の接続が切れましたが、読み直した直後のため読み直しません');
			return;
		}
		scheduled = true;
		const mark = () => {
			try { sessionStorage.setItem(IDB_LOST_RELOAD_KEY, String(Date.now())); } catch { /* 残せなくても読み直す */ }
		};
		// 決めた時点で残す（このページで続けて出たエラーも Sentry に送らないため）
		mark();
		const reload = () => {
			mark();
			if (launcherEl.isConnected && !launcherEl.hidden) {
				try { sessionStorage.setItem(FORCE_LAUNCHER_KEY, '1'); } catch { /* 残せなければ通常の起動になる */ }
			}
			location.reload();
		};
		if (document.visibilityState === 'visible') {
			reload();
			return;
		}
		const onVisible = () => {
			if (document.visibilityState !== 'visible') return;
			document.removeEventListener('visibilitychange', onVisible);
			reload();
		};
		document.addEventListener('visibilitychange', onVisible);
	};
	window.addEventListener('unhandledrejection', (event) => handle(event.reason));
	window.addEventListener('error', (event) => handle(event.error ?? event.message));
}

// 「つながったら読み込み直す」の読み直しをした印（sessionStorage。値は接続先）。
// 読み直したあとの起動で読み取って消し、その起動でも失敗したら待たずに救済画面と報告を出す（無限の読み直しにしない）
const BOOT_NETWORK_RETRY_KEY = 'ririca:bootNetworkRetry';

// サーバーが CORS のヘッダーを返さないときの案内（救済画面とサーバーの欄の下見で使う。2026-12-07）
const CORS_BLOCKED_MESSAGE = 'このサーバーはアプリからの接続を受け付けていません（Misskey 以外のサーバーの可能性があります）';

/** 救済画面・待ちの表示に使う、画面の下に重ねる枠とボタン */
function rescueBarElement(id) {
	const bar = document.createElement('div');
	bar.id = id;
	bar.setAttribute('style', [
		'position:fixed', 'left:12px', 'right:12px', 'bottom:calc(env(safe-area-inset-bottom) + 12px)',
		'z-index:2147483647', 'padding:14px', 'border-radius:14px', 'background:#1f2d23', 'color:#e4ebe2',
		'font:15px/1.5 -apple-system,BlinkMacSystemFont,sans-serif', 'box-shadow:0 6px 24px rgba(0,0,0,.4)',
		'display:grid', 'gap:8px',
	].join(';'));
	return bar;
}
function rescueButton(label, primary, onClick) {
	const b = document.createElement('button');
	b.type = 'button';
	b.textContent = label;
	b.setAttribute('style', `padding:12px;border-radius:10px;border:0;font:inherit;font-weight:600;${primary ? 'background:#a6d608;color:#1f2d23' : 'background:#33453a;color:#e4ebe2'}`);
	// click が合成されない状態でも押せるよう、touchend でも反応させる
	let done = false;
	const run = (e) => { e.preventDefault(); if (done) return; done = true; onClick(); };
	b.addEventListener('click', run);
	b.addEventListener('touchend', run);
	return b;
}

function installBootErrorRescue(instanceUrl, variantName, variantVersion) {
	// 以後の API 呼び出しを記録する（通信の失敗かどうかの見立てに使う）
	bootApiRecords = [];
	// 前の起動の容量超過の記録を持ち越さない（読み直しを決めたこと〔storageFullReloadScheduled〕は戻さない）
	bootQuotaExceeded = false;
	bootQuotaFallback = null;
	bootProfilesStripped = false;
	bootStrippedProfiles = 0;
	// この起動が、localStorage の容量超過で読み直したあとか（storage-full.js。前のページで読み直しを決めた）
	const storageFullReloadAt = readLastStorageFullReload(sessionStorage);
	afterStorageFullReload = storageFullReloadAt != null
		&& decideStorageFull({ now: Date.now(), lastReloadAt: storageFullReloadAt, pageStartedAt: window.performance?.timeOrigin ?? 0 }) === 'give-up';
	if (afterStorageFullReload) {
		startErrorReporting().then((mod) => mod?.addShellBreadcrumb?.({
			category: 'storage',
			message: '前のページで localStorage の容量超過のため読み直した',
		})).catch(() => {});
	}
	// この起動が「つながったら読み込み直す」の読み直しか（読み取ったら消す）
	let retried = false;
	try {
		retried = sessionStorage.getItem(BOOT_NETWORK_RETRY_KEY) === instanceUrl;
		sessionStorage.removeItem(BOOT_NETWORK_RETRY_KEY);
	} catch { /* 読めなければ読み直しではないとみなす */ }
	// (a) 裏で起動した・起動中に裏に回った（Android は裏に回ったアプリの通信を止める）
	let wasHidden = document.visibilityState === 'hidden';
	const onVisChange = () => {
		if (document.visibilityState === 'hidden') wasHidden = true;
	};
	document.addEventListener('visibilitychange', onVisChange);
	const appPlugin = window.Capacitor?.Plugins?.App;
	let pauseHandle = null;
	try {
		const p = appPlugin?.addListener?.('pause', () => { wasHidden = true; });
		if (p != null && typeof p.then === 'function') p.then((h) => { pauseHandle = h; }, () => {});
	} catch { /* 無ければ visibilitychange だけで見る */ }

	let handled = false;
	const cleanup = () => {
		observer.disconnect();
		document.removeEventListener('visibilitychange', onVisChange);
		try { pauseHandle?.remove?.(); } catch { /* 無視 */ }
		pauseHandle = null;
	};
	const observer = new MutationObserver(() => {
		const info = document.getElementById('errorInfo');
		if (info == null || handled) return;
		handled = true;
		cleanup();
		// 少し待って、続けて追加されるエラーと API の失敗をまとめて見る
		window.setTimeout(async () => {
			// localStorage の容量超過で読み直すことにした（noteBootStorageFull）。救済画面と報告は出さない
			if (storageFullReloadScheduled) return;
			const decide = () => decideNetworkWait({
				apiRecords: bootApiRecords,
				shellOrigin: location.origin,
				wasHidden,
				online: navigator.onLine,
				probeTexts: probeResults,
				retried,
				instanceHost: hostOf(instanceUrl),
			});
			let decision = decide();
			// (a)(b) に当たらず API が全部通信の失敗のときは、(c) DNS 解決の失敗かをネイティブの診断の結果で見る
			if (!decision.wait && !retried && allApiFailedByNetwork(bootApiRecords, location.origin)) {
				await waitOriginProbes();
				decision = decide();
			}
			if (decision.wait) {
				showNetworkWait(instanceUrl, decision.reasons);
				return;
			}
			// 裏での起動が一時的な失敗（IndexedDB の切断・ビュー遷移の中断・空の reject など）で止まっただけなら、
			// 同じ待ちにして前面に戻ったら読み直す（救済画面・報告を出さず、この版を成功にする。boot-network.js の decideBootInterrupted）
			const interrupted = decideBootInterrupted({
				wasHidden,
				retried,
				failures: bootFailureReasons,
				overflow: bootFailureOverflow,
				screenCodes: parseBootErrorCodes(bootScreenText()),
			});
			if (interrupted.wait) {
				// 落としすぎに後から気づけるよう、待ちにしたことを操作の記録に残す（このページで別のエラーが送られたときに見える）
				startErrorReporting().then((mod) => mod?.addShellBreadcrumb?.({
					category: 'boot',
					level: 'warning',
					message: '裏での起動が一時的な失敗で止まったため、救済画面ではなく待ちにした',
					data: { failures: bootFailureReasons.length },
				})).catch(() => {});
				showNetworkWait(instanceUrl, interrupted.reasons);
				return;
			}
			showBootErrorRescue(instanceUrl, variantName, variantVersion, { conditions: decision.reasons, retried, wasHidden });
		}, 1500);
	});
	observer.observe(document.documentElement, { childList: true, subtree: true });
	teardownBootErrorRescue = cleanup;
}

/** boot.js のエラーの表示（#errors の中の文字）。ERROR CODE の見立てと報告に使う */
function bootScreenText() {
	return [...document.querySelectorAll('#errors details code')].map((el) => el.textContent ?? '').join('\n');
}

/** 接続先の URL のホスト（診断の 1 行の「診断 <host>（ネイティブ）」と同じ形。解釈できなければ null） */
function hostOf(url) {
	try {
		return new URL(url).host;
	} catch {
		return null;
	}
}

/** 走っている通信の診断（probeOriginNatively）を最大 6 秒待つ */
async function waitOriginProbes() {
	await Promise.race([
		Promise.allSettled([...originProbes.values()]),
		new Promise((resolve) => window.setTimeout(resolve, 6_000)),
	]);
}

/**
 * 端末の通信の問題で起動できなかったとき（boot-network.js の decideNetworkWait）。救済画面と報告は出さず、
 * 前面に戻ったとき・オンラインに戻ったときに一度だけ読み直す。boot.js のエラー表示はそのまま見えている
 */
function showNetworkWait(instanceUrl, reasons) {
	// 端末の通信の問題で、この版（ライブアップデートの版）の不具合ではない。成功にして、前の版への巻き戻しを防ぐ
	confirmAppReady();
	let reloading = false;
	const reload = () => {
		if (reloading) return;
		reloading = true;
		try { sessionStorage.setItem(BOOT_NETWORK_RETRY_KEY, instanceUrl); } catch { /* 印が残せなくても読み直す */ }
		location.reload();
	};
	// 前面に戻った直後は通信の再開が少し遅れることがあるので、1 秒おいてから確かめる
	const reloadWhenReady = () => {
		window.setTimeout(() => {
			if (canRetryNow({ visibilityState: document.visibilityState, online: navigator.onLine })) reload();
		}, 1000);
	};
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') reloadWhenReady();
	});
	window.addEventListener('online', reloadWhenReady);
	try { window.Capacitor?.Plugins?.App?.addListener?.('resume', reloadWhenReady); } catch { /* visibilitychange で拾う */ }
	// 判定までの間に前面・オンラインに戻っていたら、待たずに読み直す（DNS 解決の失敗だけのときは、
	// 前面にいてもオンラインでもつながらないので、イベントかボタンを待つ）
	if (reasons.includes('hidden') || reasons.includes('offline')) reloadWhenReady();
	// サーバーの停止（ネイティブの診断が 5xx。2026-12-16、MISSRIRICA-6P）は、端末の側のイベントでは直らないので、時間をおいて読み直す
	if (reasons.includes('server')) window.setTimeout(reloadWhenReady, SERVER_DOWN_RETRY_MS);

	const bar = rescueBarElement('ririca-network-wait');
	const text = document.createElement('div');
	text.textContent = networkWaitMessage(reasons);
	bar.append(
		text,
		rescueButton('今すぐ読み込み直す', true, reload),
		rescueButton('Riricaメニューに戻る', false, () => {
			sessionStorage.setItem(FORCE_LAUNCHER_KEY, '1');
			location.reload();
		}),
	);
	document.body.appendChild(bar);
}

/** 起動エラーの救済画面を重ね、エラー報告がオンなら内容を Sentry に送る */
function showBootErrorRescue(instanceUrl, variantName, variantVersion, { conditions, retried, wasHidden }) {
	const detailBox = document.createElement('pre');
	const text = document.createElement('div');
	text.textContent = 'MissRirica: このサーバーの画面を開けませんでした。下のボタンで抜け出せます。';
	// 続けて追加されるエラーと通信の診断（probeOriginNatively）もまとめて送る
	(async () => {
		await waitOriginProbes();
		const screenText = bootScreenText();
		const fetchText = recentFetches.length > 0 ? `\n--- 直前の通信 ---\n${recentFetches.join('\n')}` : '';
		const stateText = `\n--- 端末の状態 ---\n裏に回った・裏で起動: ${wasHidden ? 'はい' : 'いいえ'} / navigator.onLine: ${String(navigator.onLine)}`
			+ ` / DNS 解決の失敗: ${probeResults.some(isDnsFailureText) ? 'はい' : 'いいえ'} / CORS なし: ${probeResults.some(isCorsMissingProbeText) ? 'はい' : 'いいえ'}`
			+ ` / サーバーの 5xx: ${probeResults.some((t) => isServerDownProbeText(t, hostOf(instanceUrl))) ? 'はい' : 'いいえ'}`
			+ ` / 端末のオフライン・TLS の失敗（診断）: ${probeResults.some((t) => isNativeOfflineText(t, hostOf(instanceUrl))) ? 'はい' : 'いいえ'}`
			+ ` / 読み直しのあと: ${retried ? 'はい' : 'いいえ'}`
			+ `\n${describeStorageFull({ quotaExceeded: bootQuotaExceeded, fallback: bootQuotaFallback ?? measureIdbFallbackKeys(localStorage), reloaded: afterStorageFullReload, dropped: fallbackWritesDropped })}`;
		const details = `${bootFailures.join('\n\n')}${fetchText}${stateText}\n--- boot.js の表示 ---\n${screenText}`.slice(0, 8000);
		detailBox.textContent = `${bootFailures.length > 0 ? bootFailures.join('\n\n') : screenText}${fetchText}${stateText}`;
		const cause = classifyBootError({ apiRecords: bootApiRecords, shellOrigin: location.origin, screenText, probeTexts: probeResults, instanceHost: hostOf(instanceUrl), quotaExceeded: bootQuotaExceeded });
		// サーバーが CORS のヘッダーを返さない（アプリからの接続を受け付けない）。保存データを消しても直らないので、そう案内する
		if (cause === 'cors') text.textContent = `MissRirica: ${CORS_BLOCKED_MESSAGE}。下のボタンで Riricaメニューに戻れます。`;
		// サーバーが止まっている（読み直しても 5xx のまま）。保存データを消しても直らないので、時間をおくよう案内する
		if (cause === 'server-down') text.textContent = 'MissRirica: サーバーが応答していません。時間をおいて開き直してください。';
		let host = instanceUrl;
		try { host = new URL(instanceUrl).host; } catch { /* そのまま */ }
		// 診断を待つ間に容量超過が届いて読み直すことにしたら、報告しない
		if (storageFullReloadScheduled) return;
		// 容量超過の読み直しのあとの失敗も「読み直しのあと」として送る（タグ boot_retried）
		startErrorReporting().then((mod) => mod?.reportBootError({ details, host, variant: variantName, variantVersion, cause, conditions, retried: retried || afterStorageFullReload }));
	})();

	// 容量超過が原因のときも、画面は変えない（2026-12-16 オーナー判断）。「保存データが上限」と出すと、利用者が
	// ほかのサーバーのデータなどを消すべきかと迷う。一時的な控え（idbfallback::）は、ここに来る前に自動で消して読み直している
	const bar = rescueBarElement('ririca-rescue');
	// 原因の手がかり（エラー報告がオフの人もスクリーンショットで送れるように画面に出す）
	const detail = document.createElement('details');
	const summary = document.createElement('summary');
	summary.textContent = '詳細（不具合の報告に使えます）';
	detailBox.setAttribute('style', 'margin:6px 0 0;max-height:30vh;overflow:auto;white-space:pre-wrap;word-break:break-all;font:11px/1.4 ui-monospace,Menlo,monospace;opacity:.85');
	detailBox.textContent = bootFailures.join('\n\n') || '（記録なし）';
	detail.append(summary, detailBox);
	const flushAll = async () => {
		await flushInstanceStorage(instanceUrl);
		location.reload();
	};
	bar.append(
		text,
		detail,
		rescueButton('保存データを消して開き直す', true, flushAll),
		rescueButton('Riricaメニューに戻る', false, () => {
			sessionStorage.setItem(FORCE_LAUNCHER_KEY, '1');
			location.reload();
		}),
	);
	// ライブアップデートの版で開けなかったときは、アプリに同梱の版へ戻す手段も出す。
	// （notifyAppReady は variant の画面が描かれてから呼ぶので、描かれないまま 20 秒たてば前の版へ戻るが、
	// 前の版が無い・前の版でも開けないときの逃げ道）
	bundleInfo().then((bundle) => {
		if (bundle.kind !== 'ota') return;
		bar.append(rescueButton(`アプリに同梱の版に戻す（今は ${bundle.version}）`, false, () => {
			resetToBuiltin().catch((error) => alertDialog(`戻せませんでした: ${String(error?.message ?? error)}`));
		}));
	}).catch(() => { /* 版が分からなければ出さない */ });
	document.body.appendChild(bar);
}

async function bootApp(instanceUrl, account, preferredVariant) {
	try {
		const assets = await assetsPromise;
		// variant 解決: 台帳の指定 → 既定（アセットの default）。手元のバンドルに無ければ
		// 近いものですぐ開き、裏で取得する（起動を待たせない）
		const variantName = await resolveBootVariant(assets, preferredVariant || null, null, instanceUrl);
		if (variantName == null) return;
		const variant = assets.variants[variantName];
		if (variant == null) throw new Error(`frontend variant が見つかりません: ${variantName}`);
		markVariantUsed(variantName);

		// 接続先が前回と違えば、frontend のストレージをインスタンス別プロファイルへ
		// 入れ替える（localStorage / IndexedDB ともプロファイルの退避・復元）。
		// 以前の「instance / instanceCachedAt だけ消す」暫定対処はこれで置き換えた。
		// account の書き込みより先に行うこと（プロファイル復元が上書きしないように）
		await switchStorageProfile(localStorage.getItem(LAST_BOOT_KEY), instanceUrl);
		localStorage.setItem(LAST_BOOT_KEY, instanceUrl);
		// 控えた instance（1 時間以内なら画面は /api/meta を取り直さずこれを使う）からも、サーバーの設定したトラッキングを外す（tracker-block.js）
		sanitizeCachedInstance(localStorage);

		// 接続先プロファイルの言語がこのバンドルに揃っているか確かめる（無ければ OTA 取得 or 手元言語へフォールバック）
		const bootLang = await ensureBootLang(instanceUrl, variantName, variant);
		if (bootLang == null) return; // 言語データを足した版で読み直している

		// frontend のログイン状態（本家 accounts.ts の login() と同じ形式）。
		// frontend がモジュール評価で読む前に揃える。復元されたプロファイルの
		// account より台帳の最新を正とする
		if (account != null) {
			const onboardEntry = loadAccounts().find((a) => a.instanceUrl === instanceUrl && a.account?.id === account.id);
			if (onboardEntry?.skipOnboardingOnce === true) {
				await skipOnboarding(instanceUrl, account);
				delete onboardEntry.skipOnboardingOnce;
				upsertAccount(onboardEntry);
			}
			// 今の localStorage の account が同じアカウントなら、それを土台にしてトークンだけ台帳の値にする。
			// 台帳の account はログイン時の /api/i のままなので、そのまま書くとログイン時の未読（❶ など）が
			// frontend の取り直しまで一瞬出る（account-snapshot.js）
			localStorage.setItem('account', JSON.stringify(accountForBoot(account, localStorage.getItem('account'))));
			localStorage.setItem(EXPECT_ACCOUNT_KEY, `${instanceUrl}#${account.id}`);
		} else {
			localStorage.removeItem('account');
			localStorage.removeItem(EXPECT_ACCOUNT_KEY);
		}

		// シェル連携ブリッジ。fork 側（ririca/token-signin 等）が参照するため boot.js より先に定義する。
		// listAccounts / switchAccount はアカウントメニュー（本家 accounts.ts getAccountMenu の
		// standalone 分岐）がシェル台帳でアカウントスイッチするために使う
		window.__ririca = {
			// アカウントメニューの「アカウントを追加」から呼ばれたら、ログインの入力画面で開く（launcher-intent.js）
			openLauncher(options) {
				sessionStorage.setItem(FORCE_LAUNCHER_KEY, '1');
				if (launcherViewFor(options, window.event) === 'signin') sessionStorage.setItem(LAUNCHER_VIEW_KEY, 'signin');
				else sessionStorage.removeItem(LAUNCHER_VIEW_KEY);
				location.reload();
			},
			// Misskey 側の通知設定画面からの導線（fork の standalone 分岐が呼ぶ）。
			// Riricaメニューの通知タブを開き、使用中アカウントの通知設定を展開する
			openNotificationSettings() {
				sessionStorage.setItem(FORCE_LAUNCHER_KEY, '1');
				sessionStorage.setItem(OPEN_NOTIFY_KEY, '1');
				location.reload();
			},
			listAccounts() {
				const activeId = localStorage.getItem(ACTIVE_KEY);
				return loadAccounts().map((a) => ({
					id: a.id,
					username: a.username,
					name: a.name ?? null,
					instanceUrl: a.instanceUrl,
					avatarUrl: a.avatarUrl ?? null,
					// サーバー見出し（インスタンスティッカー）用。各サーバーでのブート時に
					// /api/meta から保存した値（無ければ null → fork 側が既定表示にする）
					instanceName: a.instanceName ?? null,
					instanceIconUrl: a.instanceIconUrl ?? null,
					instanceThemeColor: a.instanceThemeColor ?? null,
					// 'native'（パスワードログイン）/ 'miauth' / 'manual'。fork 側が
					// メール未設定警告の抑制などトークン種別依存の表示に使う
					tokenKind: a.tokenKind ?? null,
					// Misskey のユーザー id（台帳の id とは別）。投稿フォームのアカウントの選択で、frontend の $i と突き合わせる
					userId: a.account?.id ?? null,
					active: a.id === activeId,
				}));
			},
			// 投稿フォームで別のアカウントとして投稿するときに、選んだアカウントのトークンを渡す（fork の accounts.ts の standalone 分岐）。
			// 接続中のサーバーの台帳のアカウントのものだけを返し、ほかは null（account-token.js）。トークンはログに出さない
			getAccountToken(id) {
				if (account == null) return Promise.resolve(null);
				return Promise.resolve(accountTokenFor(loadAccounts(), id, instanceUrl));
			},
			// 共有の受け渡し（fork の utility/standalone-share.ts が起動時に一度だけ呼ぶ）。
			// routeShare が置いた共有の内容（URLSearchParams の文字列）を渡し、今の画面の上で投稿ダイアログを開いてもらう
			// 書きかけ（本家の drafts）が残っていると、投稿ダイアログを開いた直後に本家がそれで本文・添付を上書きし、
			// アップロード済みの画像が消える（2026-12-16、iOS 実機）。そのときは渡さず、書きかけを読まない /share ページで開く（share-dialog.js）
			takePendingShare() {
				const query = sessionStorage.getItem(SHARE_DIALOG_KEY);
				sessionStorage.removeItem(SHARE_DIALOG_KEY);
				const handoff = shareHandoff(localStorage, account?.id, query);
				if ('redirect' in handoff) {
					location.href = handoff.redirect;
					return null;
				}
				return handoff.give;
			},
			switchAccount(id) {
				if (!loadAccounts().some((a) => a.id === id)) return false;
				leaveAccountPrivatePage(id);
				localStorage.setItem(ACTIVE_KEY, id);
				sessionStorage.removeItem(VISITOR_KEY);
				location.reload();
				return true;
			},
		};

		// 実機デバッグ用の診断（Web インスペクタ無しで原因を吸い上げる）:
		// 直近の JS エラー・unhandledrejection を記録し、3本指 800ms 長押しで表示する。
		// click が死んでいる状態でも touchstart は生きていることを実機動画で確認済み
		const riricaDiagLog = [];
		const pushDiag = (kind, message) => {
			riricaDiagLog.push(`${new Date().toISOString().slice(11, 19)} [${kind}] ${String(message).slice(0, 200)}`);
			if (riricaDiagLog.length > 8) riricaDiagLog.shift();
		};
		window.addEventListener('error', (e) => {
			// リソース読み込みエラー（img 等）は別ハンドラが扱うので、JS エラーのみ記録
			if (e.target !== window && e.message == null) return;
			pushDiag('error', `${e.message} @ ${(e.filename ?? '').split('/').pop()}:${e.lineno ?? ''}`);
		});
		window.addEventListener('unhandledrejection', (e) => {
			pushDiag('rejection', e.reason?.stack ?? e.reason);
		});
		installBootErrorRescue(instanceUrl, variantName, variant.version);
		// YouTube・Twitch の埋め込みを MissRirica で再生できる形に書き換える（embed-relay.js）
		installEmbedRewrite();
		fallBackToSharePage();
		// エラー報告がオンなら、以後のすべてのイベントに variant と接続先のタグを付ける
		{
			let host = instanceUrl;
			try { host = new URL(instanceUrl).host; } catch { /* そのまま */ }
			// ログインの方式（'native' パスワード / 'miauth' / 'manual' 手入力 / 'visitor' 未ログイン）。
			// MiAuth と手入力のトークンは権限が限られるので、PERMISSION_DENIED の切り分けに使う
			const tokenKind = account == null
				? 'visitor'
				: (loadAccounts().find((a) => a.instanceUrl === instanceUrl && a.account?.id === account.id)?.tokenKind ?? 'unknown');
			permissionHint.setAccount({ instanceUrl, accountId: account?.id ?? null, tokenKind });
			startErrorReporting().then((mod) => mod?.setRiricaTags({
				variant: variantName,
				variant_version: variant.version,
				server_host: host,
				token_kind: tokenKind,
			}));
		}
		// 入力イベントのトレース: click 合成が止まる不具合の切り分け用。
		// 毎タップでの Date.toISOString() 文字列生成を避け、数値時刻のみをリングバッファへ記録して診断表示時に整形する
		const riricaInputTrace = [];
		const pushTrace = (text) => {
			riricaInputTrace.push([Date.now(), text]);
			if (riricaInputTrace.length > 24) riricaInputTrace.shift();
		};
		for (const type of ['touchstart', 'touchend', 'touchcancel']) {
			window.addEventListener(type, (e) => pushTrace(`${type} n=${e.touches.length}`), { passive: true, capture: true });
		}
		for (const type of ['pointerdown', 'pointerup', 'click']) {
			window.addEventListener(type, (e) => {
				const t = e.target;
				pushTrace(`${type} ${t?.tagName ?? '?'}${e.isTrusted ? '' : '(合成外)'}`);
			}, { passive: true, capture: true });
		}
		let diagTimer = null;
		let diagShown = false; // 診断を出している間は、重ねて出さない
		window.addEventListener('touchstart', (e) => {
			if (e.touches.length !== 3) {
				if (diagTimer != null) { window.clearTimeout(diagTimer); diagTimer = null; }
				return;
			}
			if (diagShown) return;
			diagTimer = window.setTimeout(async () => {
				diagTimer = null;
				diagShown = true;
				try {
					const bundle = await bundleInfo();
					const center = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
					const centerDesc = center == null ? 'null'
						: `${center.tagName}.${String(center.className).slice(0, 40)} z=${getComputedStyle(center).zIndex}`;
					const bodyLast = [...document.body.children].slice(-3)
						.map((el) => `${el.tagName}.${String(el.className).slice(0, 30)}`).join(' / ');
					const formattedTrace = riricaInputTrace.length > 0
						? [...riricaInputTrace].reverse().map(([at, text]) => `${new Date(at).toISOString().slice(14, 23)} ${text}`)
						: ['(なし)'];
					// JS の alert / confirm は使わない（出したまま裏に回ると iOS でアプリが落ちる。dialog.js の冒頭、MISSRIRICA-2Z）
					await alertDialog([
						`診断 ${location.pathname}`,
						`アプリの版: ${shellDisplayVersion(bundle.version)}（${bundle.version}・${bundle.kind === 'ota' ? 'ライブアップデート' : '同梱'}）`,
						`中央最前面: ${centerDesc}`,
						`body末尾: ${bodyLast}`,
						'--- 入力イベント（新しい順）---',
						...formattedTrace,
						'--- 直近のエラー ---',
						...(riricaDiagLog.length > 0 ? riricaDiagLog : ['(なし)']),
					].join('\n'), { monospace: true });
					// ライブアップデートの版で不具合が起きたときの逃げ道
					if (bundle.kind === 'ota' && await confirmDialog(`ライブアップデートの版（${bundle.version}）をやめて、アプリに同梱の版に戻しますか？すぐに再読み込みします。`, { okLabel: '戻す' })) {
						resetToBuiltin().catch((error) => alertDialog(`戻せませんでした: ${String(error?.message ?? error)}`));
					}
				} finally {
					diagShown = false;
				}
			}, 800);
		}, { passive: true, capture: true });
		for (const type of ['touchend', 'touchcancel']) {
			window.addEventListener(type, () => {
				if (diagTimer != null) { window.clearTimeout(diagTimer); diagTimer = null; }
			}, { passive: true, capture: true });
		}

		// ストレージ永続化のシム: WKWebView では navigator.storage.persist() が
		// false や例外になり、設定画面の「設定の永続化」で有効にするとエラーが出る。
		// アプリの WebView データは Safari のように勝手に追い出されないため、
		// 常に永続化済みとして応答する（バナー自体も出なくなる）
		try {
			if (navigator.storage != null) {
				const alwaysPersisted = async () => true;
				try {
					navigator.storage.persist = alwaysPersisted;
					navigator.storage.persisted = alwaysPersisted;
				} catch { /* WebKit はインスタンスへの代入を拒否することがある */ }
				if (navigator.storage.persist !== alwaysPersisted) {
					const proto = Object.getPrototypeOf(navigator.storage);
					Object.defineProperty(proto, 'persist', { value: alwaysPersisted, configurable: true, writable: true });
					Object.defineProperty(proto, 'persisted', { value: alwaysPersisted, configurable: true, writable: true });
				}
			}
		} catch { /* それでも駄目な環境では従来挙動のまま */ }

		// URL プレビュー（OGP カード）・YouTube プレーヤー・RSS・io の TL のリアルタイム更新の救済:
		// frontend はルート相対の /url?url=...（インスタンスの summaly プロキシ）や /api/fetch-rss、
		// io は /notes/<id>.json を叩くが、standalone 配信ではシェルのオリジンに行って 404 や index.html になる
		// （instance-path.js）。fetch を包んで接続先インスタンスへ付け替える。/url と /notes/<id>.json は CORS ヘッダを
		// 返さないため、ネイティブでは CapacitorHttp（CORS の外側）で取得して Response に
		// 包み直す（Web プレビューでは直接 fetch に任せる）。/api/ は CORS を返すので付け替えた先へ fetch する。
		// io の利用状況の報告（/api/usage）は送らずに 204 の空応答を返す
		const nativeFetch = window.fetch.bind(window);
		const nativeGetJson = (target, init, kind) => {
			const http = window.Capacitor?.Plugins?.CapacitorHttp;
			if (http == null || window.Capacitor?.getPlatform?.() === 'web') return nativeFetch(target, init);
			return userAgentHeader().then((headers) => http.request({
				url: target,
				method: 'GET',
				headers: { Accept: 'application/json', ...headers },
				connectTimeout: 15_000,
				readTimeout: 15_000,
			})).then((res) => {
				// 204・304 などは本文を持てない（Response が例外を投げる）
				const nullBody = res.status === 204 || res.status === 205 || res.status === 304;
				const body = nullBody ? null : (typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? null));
				return new Response(body, { status: res.status, headers: { 'Content-Type': 'application/json' } });
			}, (error) => {
				// URL プレビュー（/url）は 504 の応答にして「プレビューなし」にする。ほかはネイティブの失敗を fetch と同じ
				// 「通信そのものの失敗」にする（オフラインの判定と [通信] のまとめ方を効かせる）。判定は native-http.js
				return nativeGetFailure(kind, error, target);
			});
		};
		const variantClientAssets = Array.isArray(variant.clientAssets) && variant.clientAssets.length > 0
			? { variant: variantName, files: variant.clientAssets }
			: null;
		window.fetch = function (input, init) {
			try {
				const raw = typeof input === 'string' ? input
					: (input instanceof Request ? input.url : String(input));
				const rewrite = instanceRewrite(raw, window.location.href, instanceUrl, variantClientAssets);
				if (rewrite?.kind === 'blocked') {
					return Promise.resolve(new Response(null, { status: 204 }));
				}
				if (rewrite?.kind === 'local' || rewrite?.kind === 'api') {
					return nativeFetch(input instanceof Request ? new Request(rewrite.target, input) : rewrite.target, init);
				}
				if (rewrite?.kind === 'summaly' || rewrite?.kind === 'note-json') {
					return nativeGetJson(rewrite.target, init, rewrite.kind);
				}
			} catch { /* 解釈できない引数は素通しする */ }
			return nativeFetch(input, init);
		};

		// Riricaメニューへ戻る 2 本指の長押し（800ms）は 2026-12-25 に外した（オーナー判断）。Riricaメニューへは
		// Misskey のアカウントメニュー（__ririca.openLauncher）から戻る。boot.js がエラーを出したときは救済画面・待ちの表示のボタンで戻る。
		// エラーも出さずに描かれないまま止まったとき（confirmWhenMounted の 12 秒）は、戻る手段が無い

		// 端末端スワイプの「戻る」はネイティブに任せる（2026-12-02 実機確認）:
		// iOS は allowsBackForwardNavigationGestures（ViewController.swift）が pushState の
		// SPA でも発火する。Android は OS の戻る（ボタン・ジェスチャ）を back-button.js が
		// @capacitor/app の backButton で受ける。かつての JS 実装（touchstart/touchmove → history.back）は
		// ネイティブとの二重発火を避けるため撤去した

		// 絵文字画像の救済: frontend はルート相対の /twemoji/*.svg・/fluent-emoji/*.png
		// （frontend-shared/js/emoji-base.ts）と、リモートカスタム絵文字の
		// /emoji/<name>@<host>.webp（frontend-shared/js/emoji-name.ts。リアクションの
		// チップとプレビューの両方が使う）を参照するが、standalone 配信ではシェルの
		// オリジンに行って 404 になる。読み込み失敗を capture で拾い、接続先インスタンスの
		// 同パスへ1回だけ差し替える（<img> の表示に CORS は不要）。
		// 本文中のメンションのアイコン（MkMention.vue の /avatar/@<user>@<host>。インスタンスが
		// 実際の画像へリダイレクトする）も同じくルート相対なので、ここで一緒に救う（2026-12-04 オーナー報告）
		// /client-assets/ は www に同梱している（build-shell）が、サーバー独自の素材など同梱に無いものはここで救う
		// サーバーアイコンが未設定のサーバーでは、画面が代わりに /favicon.ico を出す（サイドバー・サーバー情報・
		// インスタンスのティッカーなど）。これも接続先の同じパスで救う（2026-12-16 利用者の報告、crafters.aosankaku.net）
		// Cluckey（Calckey 系）の画面は、素材を /static-assets/（バッジ・不明なユーザーの画像など）に、
		// 画像の中継を /proxy/ に、どちらもルート相対で置く（2026-12-20、Plan 0018）
		const isEmojiAssetPath = (p) => p.startsWith('/twemoji/') || p.startsWith('/fluent-emoji/') || p.startsWith('/blobmoji/') || p.startsWith('/noto-emoji/') || p.startsWith('/emoji/') || p.startsWith('/avatar/') || p.startsWith('/client-assets/') || p.startsWith('/static-assets/') || p.startsWith('/proxy/') || p === '/favicon.ico';
		window.addEventListener('error', (e) => {
			const img = e.target;
			if (img == null || img.tagName !== 'IMG') return;
			const raw = img.getAttribute('src') ?? '';
			const path = raw.startsWith(location.origin) ? raw.slice(location.origin.length) : raw;
			if (isEmojiAssetPath(path)) {
				if (img.dataset.riricaEmojiFallback != null) return;
				img.dataset.riricaEmojiFallback = '1';
				img.src = new URL(path, instanceUrl).href;
				return;
			}
			// 差し替え後（インスタンス絶対 URL）が瞬断などで失敗すると、MkEmoji には error
			// 処理が無く壊れ画像アイコンのまま固定される。1.5 秒後に1回だけ再試行する
			if (img.dataset.riricaEmojiFallback === '1' && raw.startsWith(instanceUrl) && isEmojiAssetPath(raw.slice(instanceUrl.length))) {
				img.dataset.riricaEmojiFallback = '2';
				const retryUrl = raw + (raw.includes('?') ? '&' : '?') + 'riricaRetry=1';
				window.setTimeout(() => { img.src = retryUrl; }, 1500);
			}
		}, true);

		// config.ts（frontend-shared）がモジュール評価時に読むメタ。boot.js より先に置く
		const meta = document.createElement('meta');
		meta.setAttribute('property', 'instance_url');
		meta.setAttribute('content', instanceUrl);
		document.head.appendChild(meta);
		// サーバー名（config.ts の instanceName）。本来はサーバーが返す HTML の og:site_name に
		// 入っていて、無いとドメイン名になる（アカウントメニューのサーバーティッカーで接続中の
		// サーバーだけドメイン表示だった。2026-12-02 オーナー報告）。台帳に保存した名前を入れる。
		// そのサーバーで初めて起動するときは名前が未保存なので、従来どおりドメイン名になる
		const savedName = loadAccounts().find((a) => a.instanceUrl === instanceUrl && a.instanceName)?.instanceName;
		if (savedName) {
			const siteName = document.createElement('meta');
			siteName.setAttribute('property', 'og:site_name');
			siteName.setAttribute('content', savedName);
			document.head.appendChild(siteName);
		}

		// 本家 base.tsx のインライン定数相当（boot.js が LANGS / CLIENT_ENTRY を参照する）。
		// variant の boot.js は build-shell のベース書き換えで /vite/<flavor>/ を自分の
		// ルートとして参照するため、clientEntry は素のままで良い
		window.VERSION = variant.version;
		window.CLIENT_ENTRY = variant.clientEntry;
		window.LANGS = variant.langs;
		// 本家 2026.12.1-rc.0（e9d2aa3735）からの boot.js は CLIENT_MODULE_PRELOADS も読む（未定義だと ReferenceError で起動しない）。
		// 起動に要るモジュールの先読み（modulepreload）の一覧で、無くても import で取れるので空で渡す
		window.CLIENT_MODULE_PRELOADS = Array.isArray(variant.modulePreloads) ? variant.modulePreloads : [];

		// エントリ CSS（本家 base.tsx の <link rel="stylesheet" href="/vite/..."> 相当）。
		// loader は variant 自身のものを読む（版で中身が違う）
		for (const href of [...variant.css.map((f) => `/vite/${variantName}/${f}`), `/vite/${variantName}/loader/style.css`]) {
			const link = document.createElement('link');
			link.rel = 'stylesheet';
			link.href = href;
			document.head.appendChild(link);
		}

		// tempura などの boot.js は本体を document の DOMContentLoaded の中で始める。シェルが boot.js を読むのは
		// ページの読み込み後なので、そのままではイベントが二度と来ず起動しない（2026-12-03 variant の
		// 起動確認で判明）。boot.js の評価中に登録された DOMContentLoaded の処理はその場で呼ぶ。
		// 手当てが要る variant は ririca-assets.json の quirks（script/variant-rules.json）で印を付ける
		const originalAddEventListener = document.addEventListener;
		if (document.readyState !== 'loading' && hasQuirk(variant, 'dom-content-loaded')) {
			document.addEventListener = function (type, listener, options) {
				if (type === 'DOMContentLoaded' && typeof listener === 'function') {
					queueMicrotask(() => listener.call(document, new Event('DOMContentLoaded')));
					return undefined;
				}
				return originalAddEventListener.call(this, type, listener, options);
			};
		}
		try {
			await new Promise((resolve, reject) => {
				const script = document.createElement('script');
				script.src = `/vite/${variantName}/loader/boot.js`;
				script.onload = resolve;
				script.onerror = () => reject(new Error('loader（boot.js）を読み込めませんでした。'));
				document.head.appendChild(script);
			});
		} finally {
			document.addEventListener = originalAddEventListener;
		}

		// ここまで来ればアプリ側（boot.js の renderError 含む）が画面を引き継ぐ。
		// Riricaメニュー専用の CSS も DOM から外して Misskey のスタイル計算を軽くする
		launcherEl.remove();
		document.getElementById('ririca-launcher-css')?.remove();
		showingMisskey = account != null;
		// 裏で取ったフォーク・バージョンへ自動で切り替えて読み直したなら、そう知らせる（variant-auto-switch.js）
		{
			const switched = takePendingSwitchNotice(localStorage, variantName);
			if (switched != null) window.setTimeout(() => showSystemToast(switched), 800);
		}
		// variant の画面が描かれたら、この版（ライブアップデートの版）を「成功」にする
		confirmWhenMounted();

		// 起動したクライアントのバージョンをシステムトーストで知らせる（ログイン時のみ）。
		// 毎回は出さない: サーバーごとに「前回知らせた variant と版」を覚えておき、変わったときだけ
		// 出す（初めてのサーバー / アプリ更新で同梱の版が上がった / サーバー側の更新で選ばれる
		// variant が変わった）。Misskey 本体の更新ダイアログでは分からない「このサーバーで
		// どの variant が選ばれたか」を伝えるのが役目（オーナー要望 2026-12-02）
		if (account != null) {
			const shownKey = `${variantName}@${variant.version}`;
			let shown = {};
			try { shown = JSON.parse(localStorage.getItem(VARIANT_TOAST_SHOWN_KEY) ?? '{}') ?? {}; } catch { shown = {}; }
			if (shown[instanceUrl] !== shownKey) {
				showSystemToast(`${variant.version} として起動しました`);
				shown[instanceUrl] = shownKey;
				try { localStorage.setItem(VARIANT_TOAST_SHOWN_KEY, JSON.stringify(shown)); } catch { /* 保存できなくても起動は続ける */ }
			}
		}

		// 不具合の報告先の案内（アプリの起動 20 回に 1 回。オーナー要望 2026-12-03）。MissRirica 由来の
		// 不具合が Misskey 本家やサーバーの管理者に報告されないよう、報告先を時々知らせる。
		// サーバー・アカウントの切り替えでは数えない（launch-count.js）
		{
			let counted = false;
			try { counted = sessionStorage.getItem(LAUNCH_COUNTED_KEY) != null; } catch { /* 読めなければ数える */ }
			const launch = countLaunch(localStorage.getItem(LAUNCH_COUNT_KEY), counted);
			if (launch.increment) {
				try {
					localStorage.setItem(LAUNCH_COUNT_KEY, String(launch.count));
					sessionStorage.setItem(LAUNCH_COUNTED_KEY, '1');
				} catch { /* 数えられなくても起動は続ける */ }
			}
			if (launch.show) {
				window.setTimeout(() => showSystemToast('MissRirica で起きた不具合は、Misskey 本家やサーバーの管理者ではなく MissRirica に報告してください（#MissRirica）'), 2500);
			}
		}

		// サーバーの名前・アイコン・テーマ色を台帳に反映する（アカウントメニューの
		// サーバー見出し用。結果は待たない。ログイン中以外のサーバーの分は、
		// そのサーバーで最後にブートしたときの保存値が使われる）。
		// 同じ応答の版から、自動で選んだ variant を選び直して台帳に保存する（次の起動から使う。variant-reselect.js）
		if (account != null) {
			fetch(`${instanceUrl}/api/meta`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ detail: false }),
				signal: AbortSignal.timeout(10_000),
			}).then((res) => (res.ok ? res.json() : null)).then((meta) => {
				if (meta == null) return;
				// 規則が指したフォークを、OTA の catalog を得ていないため選べなかったときは選び直さない（save が null。2026-12-18）
				const recommended = recommendVariant(meta.version, assets, meta.repositoryUrl, meta.basedMisskeyVersion).save;
				const reselected = reselectAutoVariants(loadAccounts(), instanceUrl, recommended);
				if (reselected.length > 0) console.log(`[variant] ${instanceUrl} の動作バージョンを ${recommended} に選び直しました（次の起動から）`);
				// 次の起動から別の variant で開くなら、今回の版の不一致は知らせない（次の起動で解消する見込み）
				if (!(reselected.length > 0 && recommended !== variantName)) {
					notifyVersionMismatch(instanceUrl, meta.version, variantName, variant.version);
				}
				startErrorReporting().then((mod) => mod?.setRiricaTags({ server_version: meta.version }));
				const iconUrl = meta.iconUrl != null ? new URL(meta.iconUrl, instanceUrl).href : null;
				const reselectedById = new Map(reselected.map((e) => [e.id, e]));
				const updates = [];
				for (const entry of loadAccounts()) {
					const merged = reselectedById.get(entry.id) ?? entry;
					if (merged.instanceUrl !== instanceUrl) continue;
					merged.instanceName = meta.name ?? null;
					merged.instanceShortName = meta.shortName ?? null;
					merged.instanceIconUrl = iconUrl;
					merged.instanceThemeColor = meta.themeColor ?? null;
					updates.push(merged);
				}
				upsertAccountsBatch(updates);
			}).catch(() => { /* 取得できなくても起動には影響しない */ });
		}

		// push の後始末と購読の追従（結果を待たない）
		retryPendingUnsubs().catch(() => {});
		if (account != null) {
			const entry = loadAccounts().find((a) => a.id === localStorage.getItem(ACTIVE_KEY));
			if (entry != null) ensurePushSubscription(entry).catch(() => {});
		}
	} catch (error) {
		// 通知のタップで開く先へ移動している最中なら、ページの移動で読み込みが中断されただけ。
		// ここで使用中のアカウントを消すと、切り替えたアカウントが外れてランチャに戻ってしまう
		// （iOS のコールドスタートで、保持されたタップがブートの開始後に届いたとき。2026-12-04）
		if (notificationRouting) return;
		// ブートに失敗したらランチャへ戻し、保存済み設定での自動ブートループを防ぐ
		localStorage.removeItem(ACTIVE_KEY);
		sessionStorage.removeItem(VISITOR_KEY);
		showLauncher({ failed: true });
		// タブより上（カード先頭）に出す。どちらのタブが開いていても見える
		showError(`起動に失敗しました: ${String(error?.message ?? error)}`, tabsEl);
	}
}

// ---- ランチャ UI ----------------------------------------------------------

// ---- アカウント別の通知設定 --------------------------------------------------
// 設定の正は relay 側（PATCH /subscriptions/:id）。entry.notifyFilters は表示用のコピー。
// 区分は relay の filter.ts と同じ7区分

const NOTIFY_FILTER_TYPES = [
	['mention', 'メンション'],
	['reply', '返信'],
	['quote', '引用'],
	['renote', 'リノート'],
	['reaction', 'リアクション'],
	['follow', 'フォロー関連'],
	['other', 'その他'],
];

// ---- 通知の文面の既定（全アカウント共通。オーナー要望 2026-12-02） -----------------
// 個別設定していないアカウント（entry.notifyStyleCustom !== true）は既定に従う。
// 正は relay 側の購読ごとの style なので、既定を変えたら該当アカウントへまとめて PATCH する

const NOTIFY_STYLE_DEFAULT_KEY = 'ririca:notifyStyleDefault';
const BUILTIN_NOTIFY_STYLE = { title: 'user', detail: 'full', stripName: false, preferShortName: false };

function loadNotifyStyleDefault() {
	try {
		const raw = JSON.parse(localStorage.getItem(NOTIFY_STYLE_DEFAULT_KEY) ?? 'null');
		if (raw != null && typeof raw === 'object') return { ...BUILTIN_NOTIFY_STYLE, ...raw };
	} catch { /* 壊れた値は既定に戻す */ }
	return { ...BUILTIN_NOTIFY_STYLE };
}

function isBuiltinNotifyStyle(style) {
	return style.title === BUILTIN_NOTIFY_STYLE.title
		&& style.detail === BUILTIN_NOTIFY_STYLE.detail
		&& style.stripName === BUILTIN_NOTIFY_STYLE.stripName
		&& (style.preferShortName === true) === BUILTIN_NOTIFY_STYLE.preferShortName;
}

// 通知のタイトルに使う自分（受け取るアカウント）の表示名
function accountLabelOf(entry) {
	return entry.name ? entry.name : `@${entry.username}`;
}

// 文面プレビュー用の名前一式（アカウント個別パネル）
function notifyLabelsOf(entry) {
	return { server: serverLabelOf(entry), shortName: entry.instanceShortName ?? null, account: accountLabelOf(entry) };
}

function serverLabelOf(entry) {
	if (entry.instanceName) return entry.instanceName;
	try { return new URL(entry.instanceUrl).hostname; } catch { return 'サーバー'; }
}

// 1アカウントの購読へ style を送る。成功したら台帳の表示用コピーも更新する（保存は呼び出し側）
async function patchNotifyStyle(entry, style) {
	const body = {
		style: {
			title: style.title,
			detail: style.detail,
			stripName: style.stripName,
			preferShortName: style.preferShortName === true,
			serverName: serverLabelOf(entry),
			...(entry.instanceShortName ? { serverShortName: entry.instanceShortName } : {}),
			accountName: accountLabelOf(entry),
		},
	};
	const res = await fetch(`${RELAY_URL}/subscriptions/${entry.push.id}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json', 'X-Delete-Token': entry.push.deleteToken },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	entry.notifyStyle = body.style;
}

// 既定を保存し、既定に従う全アカウントへ適用する。失敗した件数を返す
async function applyNotifyStyleDefault(style) {
	localStorage.setItem(NOTIFY_STYLE_DEFAULT_KEY, JSON.stringify(style));
	let failed = 0;
	const updated = [];
	for (const entry of loadAccounts()) {
		if (entry.push == null || entry.notifyStyleCustom === true) continue;
		try {
			await patchNotifyStyle(entry, style);
			updated.push(entry);
		} catch {
			failed++;
		}
	}
	upsertAccountsBatch(updated);
	return failed;
}

// 文面スタイルの select 2つ + checkbox 2つ + 例文プレビューを作る（既定パネルと個別パネルで共用）。
// labels: { server, shortName, account } はプレビューに使う名前
function buildNotifyStyleControls(initial, labels, onChange) {
	const wrap = document.createElement('div');
	wrap.className = 'notify-style';
	const mkSelect = (options, value) => {
		const sel = document.createElement('select');
		for (const [v, text] of options) {
			const opt = document.createElement('option');
			opt.value = v;
			opt.textContent = text;
			sel.appendChild(opt);
		}
		sel.value = value;
		return sel;
	};
	const titleSel = mkSelect([
		['user', '相手の名前'],
		['server', 'サーバー名'],
		['self', '自分の名前 [サーバー名]'],
		['serverSelf', '[サーバー名] 自分の名前'],
		['app', 'アプリ名のみ'],
	], initial.title ?? 'user');
	const detailSel = mkSelect([
		['full', '本文まで出す'],
		['name', '相手まで出す'],
		['none', '内容を伏せる'],
	], initial.detail ?? 'full');
	const titleRow = document.createElement('label');
	titleRow.className = 'notify-style-row';
	titleRow.append('タイトル: ', titleSel);
	const detailRow = document.createElement('label');
	detailRow.className = 'notify-style-row';
	detailRow.append('内容: ', detailSel);
	const stripRow = document.createElement('label');
	stripRow.className = 'notify-style-row';
	const stripCb = document.createElement('input');
	stripCb.type = 'checkbox';
	stripCb.checked = initial.stripName === true;
	stripRow.append(stripCb, ' 名前のカスタム絵文字を取り除く');
	const shortRow = document.createElement('label');
	shortRow.className = 'notify-style-row';
	const shortCb = document.createElement('input');
	shortCb.type = 'checkbox';
	shortCb.checked = initial.preferShortName === true;
	shortRow.append(shortCb, ' サーバー名に略称を使う（設定されていれば）');
	const preview = document.createElement('p');
	preview.className = 'notify-style-preview';

	const value = () => ({ title: titleSel.value, detail: detailSel.value, stripName: stripCb.checked, preferShortName: shortCb.checked });
	// 文面の組み立ては relay の buildNotification（relay/src/fcm.ts）と同じ規則
	const renderPreview = () => {
		const st = value();
		const phrase = `${st.stripName ? 'みすきー' : 'みすきー:neko:'}からのメンション`;
		const server = st.preferShortName && labels.shortName ? labels.shortName : labels.server;
		let t;
		let b;
		if (st.title === 'user') {
			t = phrase;
			b = st.detail === 'full' ? 'こんにちは！' : '';
		} else {
			t = st.title === 'server' ? server
				: st.title === 'self' ? `${labels.account} [${server}]`
					: st.title === 'serverSelf' ? `[${server}] ${labels.account}`
					: 'MissRirica';
			b = st.detail === 'full' ? `${phrase}: こんにちは！`
				: st.detail === 'name' ? phrase
					: st.title === 'app' ? '新しい通知があります' : '新しい通知';
		}
		preview.textContent = `例:【${t}】${b}`;
	};
	for (const el of [titleSel, detailSel, stripCb, shortCb]) {
		el.addEventListener('change', () => {
			renderPreview();
			onChange(value());
		});
	}
	renderPreview();
	wrap.append(titleRow, detailRow, stripRow, shortRow, preview);
	return {
		el: wrap,
		value,
		set(style) {
			titleSel.value = style.title;
			detailSel.value = style.detail;
			stripCb.checked = style.stripName === true;
			shortCb.checked = style.preferShortName === true;
			renderPreview();
		},
		setDisabled(disabled) {
			for (const el of [titleSel, detailSel, stripCb, shortCb]) el.disabled = disabled;
			wrap.classList.toggle('is-disabled', disabled);
		},
	};
}

// ---- Web からの設定の引き継ぎ案内（オーナー要望 2026-12-02） -----------------------
// Misskey 本体の「設定のプロファイル」（自動バックアップ / エクスポート / バックアップから
// 復元 / インポート）を使う。クラウドのバックアップはサーバーのレジストリに入り、
// パスワードでログインしたトークン（Web と同じ種類）からは見えるが、MiAuth・手入力の
// トークンは連携アプリごとに保存領域が分かれていて見えない。そのため方式で手順を分ける

function buildTransferGuide(accounts) {
	const details = document.createElement('details');
	details.className = 'transfer-guide';
	const summary = document.createElement('summary');
	summary.textContent = 'Web から設定を引き継ぐ';
	details.appendChild(summary);

	const mkPara = (text, className) => {
		const p = document.createElement('p');
		if (className) p.className = className;
		p.textContent = text;
		return p;
	};
	const mkSteps = (title, steps) => {
		const wrap = document.createElement('div');
		wrap.className = 'transfer-steps';
		const h = document.createElement('h3');
		h.textContent = title;
		const ol = document.createElement('ol');
		for (const s of steps) {
			const li = document.createElement('li');
			li.textContent = s;
			ol.appendChild(li);
		}
		wrap.append(h, ol);
		return wrap;
	};

	details.append(
		mkPara('デッキ構成・絵文字パレット・テーマ・ウィジェット・プラグインなど、Misskey の設定を Web（ブラウザ・PWA）からこのアプリへ移せます。'),
		mkSteps('パスワードでログインしたアカウント', [
			'Web の Misskey で「設定」→「設定のプロファイル」を開き、「自動バックアップ」をオンにします（初めてのときはプロファイル名を付けます）。',
			'下のボタンでこのアプリの設定画面を開き、「設定のプロファイル」→「バックアップから復元」を選びます。',
		]),
		mkSteps('MiAuth・トークンで追加したアカウント', [
			'この方式では Web のクラウドバックアップが見えないため、ファイルで移します。',
			'Web の Misskey で「設定」→「設定のプロファイル」→「エクスポート」を選び、ファイルを保存します（iPhone では「ファイル」App に保存）。',
			'下のボタンでこのアプリの設定画面を開き、「設定のプロファイル」→「インポート」で保存したファイルを選びます。',
		]),
		mkPara('Misskey Play のセーブデータと下書きは、ブラウザの中だけに保存されているため、この方法では移せません。', 'transfer-note'),
	);

	const list = document.createElement('div');
	list.className = 'transfer-accounts';
	for (const entry of accounts) {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'transfer-open';
		let host = '';
		host = displayHost(entry.instanceUrl);
		const name = entry.name ? `${entry.name}（@${entry.username}）` : `@${entry.username}`;
		const how = entry.tokenKind === 'native' ? 'バックアップから復元' : 'インポート';
		button.textContent = `${name} — ${host} の設定を開く（${how}）`;
		button.addEventListener('click', () => {
			localStorage.setItem(ACTIVE_KEY, entry.id);
			sessionStorage.removeItem(VISITOR_KEY);
			location.href = '/settings';
		});
		list.appendChild(button);
	}
	details.appendChild(list);
	return details;
}

// アカウントタブ上部の「すべてのアカウントの通知の文面（既定）」パネル
/**
 * 動作バージョンの選択肢の並び順: 本家（upstream の版。新しい順）→ io → そのほかはアルファベット順
 */
function compareVariantNames(a, b) {
	const rank = (name) => (/^\d/.test(name) ? 0 : name === 'io' ? 1 : 2);
	const ra = rank(a);
	const rb = rank(b);
	if (ra !== rb) return ra - rb;
	if (ra === 0) return b.localeCompare(a, undefined, { numeric: true });
	return a.localeCompare(b);
}

/**
 * サーバーごとの動作バージョン（frontend variant）の手動選択。
 * 既定は「自動」（/api/meta の版から判定）。taiyme のように版から見分けられない fork や、
 * 自動判定が合わないときに手で選ぶ。選んだ値はそのサーバーの全アカウントに保存し、
 * frontendVariantManual が付いている間は自動判定で上書きしない。
 * 自動以外を選んでいる間は、サーバーと違う版で動かす危うさを赤字で知らせる
 */
function buildVariantPicker(instanceUrl, entries) {
	const wrap = document.createElement('div');
	wrap.className = 'variant-picker-wrap';
	const row = document.createElement('label');
	row.className = 'variant-picker';
	const caption = document.createElement('span');
	caption.textContent = '動作バージョン';
	const select = document.createElement('select');
	const warning = document.createElement('p');
	warning.className = 'variant-warning';
	warning.textContent = 'サーバーと異なるバージョンを選択すると、いかなる不具合についても保証できません。';
	const manual = entries.find((e) => e.frontendVariantManual === true)?.frontendVariant ?? null;
	warning.hidden = manual == null;
	const autoOption = document.createElement('option');
	autoOption.value = '';
	autoOption.textContent = `自動${entries[0]?.frontendVariant && manual == null ? `（${entries[0].frontendVariant}）` : ''}`;
	select.appendChild(autoOption);
	assetsPromise.then((assets) => {
		// 更新サーバーが知っている variant も並べる（手元に無ければ次に開くときに取得する）
		const versions = { ...(serverCatalog()?.variants ?? {}) };
		for (const [name, v] of Object.entries(assets.variants ?? {})) versions[name] = v.version;
		const names = Object.keys(versions).sort(compareVariantNames);
		for (const name of names) {
			const option = document.createElement('option');
			option.value = name;
			option.textContent = `${name}（${variantBaseVersion(versions[name])}）`;
			select.appendChild(option);
		}
		select.value = manual ?? '';
		// 自動のときは、今使っているフォーク・バージョンの frontend の版も添える（Plan 0024 項目 4）
		const autoName = manual == null ? entries[0]?.frontendVariant : null;
		if (autoName != null && versions[autoName] != null) autoOption.textContent = `自動（${autoName}・${variantBaseVersion(versions[autoName])}）`;
	}).catch(() => { /* 一覧が読めなければ「自動」だけ */ });
	select.addEventListener('change', () => {
		warning.hidden = select.value === '';
		const value = select.value;
		const targets = loadAccounts().filter((a) => a.instanceUrl === instanceUrl);
		for (const entry of targets) {
			if (value === '') {
				// 自動に戻す: 次の起動で接続先の版から判定し直す
				delete entry.frontendVariant;
				delete entry.frontendVariantManual;
			} else {
				entry.frontendVariant = value;
				entry.frontendVariantManual = true;
			}
		}
		upsertAccountsBatch(targets);
		showSystemToast(value === '' ? '動作バージョンを自動に戻しました（次に開いたときに判定します）' : `動作バージョンを ${value} にしました（次に開いたときから使います）`);
	});
	row.append(caption, select);
	wrap.append(row, warning);
	return wrap;
}

/** エラーの自動収集のオン/オフ。既定オンで、オフにした端末は Sentry へ送らない */
function buildErrorReportingPanel() {
	const details = document.createElement('details');
	details.className = 'notify-default error-reporting';
	const summary = document.createElement('summary');
	summary.textContent = 'エラーの自動収集';
	const row = document.createElement('label');
	row.className = 'notify-style-row';
	const cb = document.createElement('input');
	cb.type = 'checkbox';
	cb.checked = localStorage.getItem(ERROR_REPORTING_KEY) !== 'off';
	row.append(cb, ' エラー情報を自動で送る');
	const note = document.createElement('p');
	note.className = 'notify-note';
	note.textContent = 'エラー情報を自動的に収集してアプリの改善に役立てています。';
	cb.addEventListener('change', async () => {
		if (cb.checked) {
			localStorage.setItem(ERROR_REPORTING_KEY, 'on');
			await startErrorReporting();
		} else {
			localStorage.setItem(ERROR_REPORTING_KEY, 'off');
			// 送信を止める（SDK の破棄は再起動で完了する）
			if (sentryModule != null) await sentryModule.closeSentry();
			sentryModule = null;
			sentryFeedbackOnly = false;
		}
	});
	details.append(summary, row, note);
	return details;
}

/**
 * 「バグ報告・要望を送る」（2026-12-05 オーナー案。問い合わせフォームの代わり。2026-12-06 にエラーの自動収集と別の項目へ分けた）。
 * Sentry の User Feedback で送る（entry.js の sendFeedback）。エラーの自動収集をオフにしていても、
 * フィードバック専用で初期化して送る（sentryForFeedback）。返信先の欄は 2026-12-06 に外した（オーナー判断）
 */
function buildFeedbackPanel() {
	const details = document.createElement('details');
	details.className = 'notify-default feedback-panel';
	const summary = document.createElement('summary');
	summary.textContent = 'バグ報告・要望を送る';
	const form = document.createElement('form');
	form.className = 'feedback-form';
	const kindRow = document.createElement('label');
	kindRow.className = 'notify-style-row';
	const kind = document.createElement('select');
	for (const [value, text] of [['bug', 'バグ'], ['request', '要望']]) {
		const option = document.createElement('option');
		option.value = value;
		option.textContent = text;
		kind.appendChild(option);
	}
	kindRow.append('種類', kind);
	const title = document.createElement('input');
	title.type = 'text';
	title.maxLength = 100;
	title.required = true;
	title.placeholder = 'タイトル（例: 通知をタップしても開かない）';
	const body = document.createElement('textarea');
	body.rows = 5;
	body.maxLength = 4000;
	body.placeholder = '内容（起きたこと・使っているサーバーなど）';
	const note = document.createElement('p');
	note.className = 'notify-note';
	note.textContent = '書いた内容と、アプリ・サーバーのバージョン、端末の種類を送ります。';
	const send = document.createElement('button');
	send.type = 'submit';
	send.className = 'launcher-primary';
	send.textContent = '送る';
	const status = document.createElement('p');
	status.className = 'notify-status';
	status.hidden = true;
	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		if (title.value.trim() === '') {
			title.focus();
			return;
		}
		document.activeElement?.blur?.();
		send.disabled = true;
		status.hidden = false;
		status.textContent = '送っています…';
		let sent = false;
		try {
			const mod = await sentryForFeedback();
			sent = mod != null && await mod.sendFeedback({
				kind: kind.value,
				title: title.value,
				body: body.value,
			});
		} catch { /* 下で失敗として出す */ }
		send.disabled = false;
		if (sent) {
			title.value = '';
			body.value = '';
			status.textContent = '送りました。ありがとうございます';
			window.setTimeout(() => { status.hidden = true; }, 3000);
		} else {
			status.textContent = '送れませんでした。通信できる状態でもう一度送ってください';
		}
	});
	form.append(kindRow, title, body, note, send, status);
	details.append(summary, form);
	return details;
}

function buildNotifyDefaultPanel() {
	const details = document.createElement('details');
	details.className = 'notify-default';
	const summary = document.createElement('summary');
	summary.textContent = '通知の文面の既定（すべてのアカウント）';
	const status = document.createElement('p');
	status.className = 'notify-status';
	status.hidden = true;
	const controls = buildNotifyStyleControls(loadNotifyStyleDefault(), { server: 'サーバー名', shortName: '略称', account: '自分の名前' }, async (style) => {
		status.hidden = false;
		status.textContent = '適用中…';
		const failed = await applyNotifyStyleDefault(style);
		status.textContent = failed === 0
			? '既定に従うすべてのアカウントへ適用しました'
			: `${failed} 件のアカウントで適用に失敗しました。通信できる状態でもう一度変更してください`;
		if (failed === 0) window.setTimeout(() => { status.hidden = true; }, 1800);
		// 個別パネルの表示（既定に従う側）を追従させる
		for (const panel of notifyListEl.querySelectorAll('.notify-panel')) {
			panel.dispatchEvent(new CustomEvent('ririca-notify-default-changed'));
		}
	});
	const note = document.createElement('p');
	note.className = 'notify-note';
	note.textContent = '個別に設定したアカウント以外に適用されます。アカウントごとの設定は下の一覧から変えられます。';
	details.append(summary, controls.el, note, status);
	return details;
}

function buildNotifyPanel(entry) {
	const panel = document.createElement('div');
	panel.className = 'notify-panel';
	panel.dataset.entryId = entry.id;

	const current = entry.notifyFilters ?? {};
	const enabled = current.enabled !== false;
	const savedTypes = Array.isArray(current.types) ? current.types : NOTIFY_FILTER_TYPES.map(([key]) => key);

	const masterLabel = document.createElement('label');
	masterLabel.className = 'notify-master';
	const master = document.createElement('input');
	master.type = 'checkbox';
	master.checked = enabled;
	masterLabel.append(master, ' この端末に通知を送る');

	const typesWrap = document.createElement('div');
	typesWrap.className = 'notify-types';
	const typeInputs = new Map();
	for (const [key, labelText] of NOTIFY_FILTER_TYPES) {
		const label = document.createElement('label');
		const cb = document.createElement('input');
		cb.type = 'checkbox';
		cb.checked = savedTypes.includes(key);
		typeInputs.set(key, cb);
		label.append(cb, ` ${labelText}`);
		typesWrap.appendChild(label);
	}

	const status = document.createElement('p');
	status.className = 'notify-status';
	status.hidden = true;

	const syncDisabled = () => typesWrap.classList.toggle('is-disabled', !master.checked);

	const save = async () => {
		const checked = [...typeInputs].filter(([, cb]) => cb.checked).map(([key]) => key);
		// 全区分オン + マスターオンは「フィルタなし」として保存する（relay 既定と同じ形）
		const filters = {};
		if (!master.checked) filters.enabled = false;
		if (checked.length < NOTIFY_FILTER_TYPES.length) filters.types = checked;
		syncDisabled();
		status.hidden = false;
		status.textContent = '保存中…';
		try {
			const res = await fetch(`${RELAY_URL}/subscriptions/${entry.push.id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json', 'X-Delete-Token': entry.push.deleteToken },
				body: JSON.stringify({ filters }),
				signal: AbortSignal.timeout(10_000),
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			entry.notifyFilters = filters;
			upsertAccount(entry);
			// 通知タブの見出しの「オン / オフ」を追従させる
			panel.dispatchEvent(new CustomEvent('ririca-notify-saved', { bubbles: true }));
			status.textContent = '保存しました';
			window.setTimeout(() => { status.hidden = true; }, 1500);
		} catch (error) {
			status.textContent = `保存に失敗しました（${String(error?.message ?? error)}）。通信できる状態でもう一度変更してください`;
		}
	};
	master.addEventListener('change', save);
	for (const [, cb] of typeInputs) cb.addEventListener('change', save);
	syncDisabled();

	// 種別の細分は「詳細」に格下げする。どの通知を受け取るか自体の設定は Misskey 側
	// （設定 → 通知）にあり、ここと二重に見えると混乱するため、役割を注記で分ける
	const advanced = document.createElement('details');
	advanced.className = 'notify-advanced';
	const summary = document.createElement('summary');
	summary.textContent = '詳細（この端末に届くプッシュの種別）';
	advanced.appendChild(summary);
	advanced.appendChild(typesWrap);

	// 文面スタイル: タイトルの主役 / 内容の詳しさ / 名前の絵文字除去。
	// 正は relay 側（PATCH の style）。既定（全アカウント共通）に従うか、このアカウントだけ
	// 個別に設定するかを選べる（オーナー要望: アカウントが多いと個別に付けて回りたくない）
	const styleHead = document.createElement('p');
	styleHead.className = 'notify-style-head';
	styleHead.textContent = '通知の文面';
	const customLabel = document.createElement('label');
	customLabel.className = 'notify-style-row';
	const customCb = document.createElement('input');
	customCb.type = 'checkbox';
	customCb.checked = entry.notifyStyleCustom === true;
	customLabel.append(customCb, ' このアカウントだけ個別に設定する');

	const saveStyle = async (style, custom) => {
		status.hidden = false;
		status.textContent = '保存中…';
		try {
			await patchNotifyStyle(entry, style);
			entry.notifyStyleCustom = custom;
			upsertAccount(entry);
			status.textContent = '保存しました';
			window.setTimeout(() => { status.hidden = true; }, 1500);
		} catch (error) {
			status.textContent = `保存に失敗しました（${String(error?.message ?? error)}）。通信できる状態でもう一度変更してください`;
		}
	};
	const initialStyle = customCb.checked ? (entry.notifyStyle ?? loadNotifyStyleDefault()) : loadNotifyStyleDefault();
	const styleControls = buildNotifyStyleControls(initialStyle, notifyLabelsOf(entry), (style) => {
		if (customCb.checked) saveStyle(style, true);
	});
	styleControls.setDisabled(!customCb.checked);
	customCb.addEventListener('change', () => {
		styleControls.setDisabled(!customCb.checked);
		if (customCb.checked) {
			// 個別設定へ切り替え: 現在の表示値（＝既定）から編集を始める。保存は値の変更時
			entry.notifyStyleCustom = true;
			upsertAccount(entry);
		} else {
			// 既定へ戻す: 既定値を適用して表示も揃える
			const def = loadNotifyStyleDefault();
			styleControls.set(def);
			saveStyle(def, false);
		}
	});
	// 既定パネルで既定が変わったら、既定に従っている表示を追従させる
	panel.addEventListener('ririca-notify-default-changed', () => {
		if (!customCb.checked) styleControls.set(loadNotifyStyleDefault());
	});
	advanced.append(styleHead, customLabel, styleControls.el);

	const note = document.createElement('p');
	note.className = 'notify-note';
	note.textContent = 'ここはこの端末へのプッシュだけに効き、アプリ内の通知欄には影響しません。通知の受信自体を種別ごとに止めるには、Misskey の設定 → 通知（通知の受信設定）を使ってください。';
	advanced.appendChild(note);
	// 既にカスタマイズ済みなら開いた状態で見せる
	advanced.open = savedTypes.length < NOTIFY_FILTER_TYPES.length || entry.notifyStyleCustom === true;

	panel.append(masterLabel, advanced, status);
	return panel;
}

// ---- ランチャのタブ（アカウント / 通知 / ログイン） ---------------------------
// タブ名と section の対応。'connect' はログインのタブ（id は従来の tab-connect のまま）

let currentTab = 'accounts';

// ログインのタブの中の画面切り替え（'start' = ログイン / 新規登録のボタンだけ、
// 'signin' = サーバー・ユーザー名・パスワードの入力）
function showConnectView(view) {
	connectStartEl.hidden = view !== 'start';
	connectSigninEl.hidden = view !== 'signin';
	errorEl.hidden = true;
	updateCenteredLayout();
}

// ---- サーバーの下見（オーナー依頼 2026-12-04） ------------------------------
// サーバーの欄の入力が落ち着いたところ（入力が止まって 700ms、または欄から離れたとき）で
// /api/meta を問い合わせ、名前とアイコンを欄の下に出す。別のサーバーへ転送される URL
// （gamelore.fun → misskey.gamelore.fun など）は正式な URL を知らせ、ボタンで置き換えられる。
// ログインはどの結果でも止めない。判定の中身は server-preview.js

const SERVER_PREVIEW_DEBOUNCE_MS = 700;
// origin → 下見の結果（この起動の間だけ。つながらない・応答なしは一時的なことがあるので覚えない）
const serverPreviewCache = new Map();
let serverPreviewSeq = 0;
let serverPreviewTimer = null;
// 今出している（または問い合わせ中の）結果がどの入力のものか
let serverPreviewShownFor = null;
// 今出している結果（入力し直して同じ値に戻ったとき、確認コードの欄を出し直すために使う）
let serverPreviewLastResult = null;

function hideServerPreview() {
	serverPreviewSeq += 1; // 問い合わせ中の結果を出さない
	serverPreviewShownFor = null;
	serverPreviewEl.hidden = true;
	serverPreviewEl.replaceChildren();
	serverPreviewLastResult = null;
	updateMiauthVersionNote(null);
	setCaptchaOtpMode(false);
}

// captcha が有効なサーバー（下見の /api/meta で分かる）では、確認コードの欄を最初から出す。
// Misskey の signin-flow は、2 段階認証を設定したアカウントだけ captcha を確かめず、パスワードと
// 確認コード（token）を同じリクエストで受け付ける（SigninApiService）。設定していないアカウントは
// token があっても captcha で止まるので、この状態では確認コードを必須にし、空なら送らずに showCaptchaHelp の案内を出す
let captchaOtpMode = false;

function setCaptchaOtpMode(on) {
	if (on === captchaOtpMode) return;
	captchaOtpMode = on;
	if (otpCaptchaNoteEl != null) {
		if (otpCaptchaTextEl != null) otpCaptchaTextEl.textContent = CAPTCHA_GUIDE.previewNote;
		otpCaptchaNoteEl.hidden = !on;
	}
	// 外すときは、確認コードを求められて出した欄（next: 'totp'）は閉じない。
	// サーバーを変えたときは、欄の input のリスナーが値ごと閉じる
	if (on) signinOtpRow.hidden = false;
	else if (signinOtpInput.value.trim() === '') signinOtpRow.hidden = true;
}

/**
 * 「ほかの方法でログイン」の MiAuth のボタンの上に、2023.12 より前のサーバー（Misskey 13 系など）では
 * MiAuth の権限が限られることを出す（2026-12-07。版はサーバーの欄の下見の /api/meta。判定は server-preview.js）
 */
function updateMiauthVersionNote(result) {
	if (miauthVersionNoteEl == null) return;
	const server = result?.state === 'ok' || result?.state === 'moved' ? result.server : null;
	miauthVersionNoteEl.hidden = !isOldMiauthServer(server?.version ?? null, server?.basedMisskeyVersion ?? null);
}

/** サーバーのアイコン。iconUrl → /favicon.ico の順に試し、どちらも無ければ丸い枠だけを出す */
function serverPreviewIcon(server) {
	const urls = [server?.iconUrl, server?.fallbackIconUrl].filter((u) => typeof u === 'string');
	const box = document.createElement('span');
	box.className = 'server-preview-icon';
	if (urls.length === 0) return box;
	const img = document.createElement('img');
	img.alt = '';
	img.referrerPolicy = 'no-referrer';
	img.decoding = 'async';
	let index = 0;
	img.addEventListener('error', () => {
		index += 1;
		if (index < urls.length) img.src = urls[index];
		else img.remove();
	});
	img.src = urls[0];
	box.append(img);
	return box;
}

/** 欄の値を置き換えて、すぐに下見し直す */
function replaceServerInput(value, username) {
	instanceInput.value = value;
	if (username != null && signinUsernameInput.value.trim() === '') signinUsernameInput.value = username;
	// 確認コードの欄を閉じる既存の処理（input のリスナー）も通す
	instanceInput.dispatchEvent(new Event('input', { bubbles: true }));
	runServerPreview();
}

function renderServerPreview(result, parsed) {
	updateMiauthVersionNote(result);
	serverPreviewLastResult = result;
	setCaptchaOtpMode(isCaptchaServer(result));
	serverPreviewEl.replaceChildren();
	serverPreviewEl.classList.remove('is-stale');
	serverPreviewEl.dataset.state = result.state;
	serverPreviewEl.hidden = false;
	const row = (className = '') => {
		const el = document.createElement('div');
		el.className = `server-preview-row ${className}`.trim();
		serverPreviewEl.append(el);
		return el;
	};
	const text = (className, value) => {
		const el = document.createElement('span');
		el.className = className;
		el.textContent = value;
		return el;
	};
	const fromHost = previewHost(result.from);

	if (result.state === 'loading') {
		row('is-muted').append(text('server-preview-text', `${fromHost} を確かめています…`));
	} else if (result.state === 'ok') {
		const r = row();
		r.append(serverPreviewIcon(result.server));
		if (result.server?.name != null) r.append(text('server-preview-name', result.server.name));
		r.append(text('server-preview-host', fromHost));
	} else if (result.state === 'moved') {
		const toHost = previewHost(result.to);
		row('is-warn').append(text('server-preview-text', result.via === 'redirect'
			? `正式な URL は ${toHost} です（転送先）`
			: `このサーバーの正式な URL は ${toHost} です`));
		const r = row();
		r.append(serverPreviewIcon(result.server));
		r.append(text('server-preview-name', result.server?.name ?? toHost));
		const use = document.createElement('button');
		use.type = 'button';
		use.className = 'server-preview-use';
		use.textContent = `${toHost} を使う`;
		use.addEventListener('click', () => replaceServerInput(toHost));
		r.append(use);
	} else if (result.state === 'blocked') {
		// Web（開発プレビュー）だけ。アプリはネイティブの通信で CORS の外から確かめる
		row('is-muted').append(text('server-preview-text', `ブラウザからは ${fromHost} を確かめられませんでした`));
	} else if (result.state === 'not-misskey') {
		row('is-muted').append(text('server-preview-text', `${fromHost} は Misskey のサーバーではないようです`));
	} else if (result.state === 'timeout') {
		row('is-muted').append(text('server-preview-text', `${fromHost} から応答がありませんでした`));
	} else {
		row('is-muted').append(text('server-preview-text', `${fromHost} につながりませんでした`));
	}

	// アプリの画面からの接続（CORS）を受け付けないサーバー（server-preview.js の createRequest の corsBlocked。画面の fetch で実際に取れるかで判定）。
	// ログインはネイティブの通信なので通るが、画面の API が全部失敗するので先に知らせる
	if ((result.state === 'ok' || result.state === 'moved') && result.noCors === true) {
		row('is-warn').append(text('server-preview-text', CORS_BLOCKED_MESSAGE));
	}

	// captcha が有効なサーバーの注記は、確認コードの欄の下に出す（setCaptchaOtpMode。案内を 2 か所に出さない）

	// `@user@host` をサーバーの欄に入れたとき: ユーザー名の欄へ分けられるようにする
	if (parsed?.kind === 'account' && result.state !== 'loading') {
		const r = row('is-muted');
		r.append(text('server-preview-text', 'アカウントの書き方です'));
		const split = document.createElement('button');
		split.type = 'button';
		split.className = 'server-preview-use';
		split.textContent = 'ユーザー名と分ける';
		split.addEventListener('click', () => replaceServerInput(parsed.host, parsed.username));
		r.append(split);
	}
}

/** 下見の結果が captcha の有効なサーバーか */
function isCaptchaServer(result) {
	// 古い /api/signin のサーバー（Misskey 2024.9 まで・Cluckey などの Calckey 系）は captcha を確かめないので、確認コードを求めない
	return (result?.state === 'ok' || result?.state === 'moved') && result.server?.captcha === true && result.server?.legacySignin !== true;
}

async function runServerPreview() {
	window.clearTimeout(serverPreviewTimer);
	serverPreviewTimer = null;
	const raw = instanceInput.value.trim();
	const parsed = parseServerInput(raw);
	if (parsed.kind === 'empty') {
		hideServerPreview();
		return;
	}
	if (raw === serverPreviewShownFor) {
		serverPreviewEl.classList.remove('is-stale');
		// 入力の途中で閉じた確認コードの欄を出し直す（同じサーバーに戻ったとき）
		if (serverPreviewLastResult != null) setCaptchaOtpMode(isCaptchaServer(serverPreviewLastResult));
		return;
	}
	let origin;
	try {
		origin = normalizeInstanceUrl(parsed.kind === 'account' ? parsed.host : parsed.text);
	} catch {
		// 形式の誤りはログインを押したときに知らせる（入力の途中で警告を出さない）
		hideServerPreview();
		return;
	}
	serverPreviewShownFor = raw;
	const seq = ++serverPreviewSeq;
	let result = serverPreviewCache.get(origin);
	if (result == null) {
		renderServerPreview({ state: 'loading', from: origin }, parsed);
		result = await probeServer(origin, createServerProbeRequest(window, { userAgent: shellUserAgent }), {
			isLocalOrigin: (o) => isLocalHostname(new URL(o).hostname),
		});
		if (!['timeout', 'unreachable', 'blocked'].includes(result.state)) serverPreviewCache.set(origin, result);
		// 「〜を使う」で置き換えた直後に問い合わせ直さなくて済むよう、行き先の結果も覚える
		if (result.state === 'moved' && result.to != null && result.server != null && !serverPreviewCache.has(result.to)) {
			serverPreviewCache.set(result.to, { state: 'ok', from: result.to, server: result.server });
		}
	}
	// 入力が変わっていたら古い結果は出さない（最後の入力の結果だけを出す）
	if (seq !== serverPreviewSeq) return;
	renderServerPreview(result, parsed);
}

function setupServerPreview() {
	instanceInput.addEventListener('input', () => {
		serverPreviewEl.classList.add('is-stale');
		window.clearTimeout(serverPreviewTimer);
		serverPreviewTimer = window.setTimeout(runServerPreview, SERVER_PREVIEW_DEBOUNCE_MS);
	});
	instanceInput.addEventListener('blur', () => runServerPreview());
	// 戻る → もう一度「ログイン」で開いたときなど、値が入ったまま表示されたら下見し直す
	if (instanceInput.value.trim() !== '') runServerPreview();
}

// ---- サーバーの欄の候補（2026-12-07 オーナー依頼） ----------------------------
// 同梱のサーバー一覧（data/server-list.json。script/fetch-server-list.mjs が servers.misskey.ink から取って
// コミットしたもの）から、入力に合うサーバーを欄の下に出す。端末からは一覧のサービスに問い合わせない。
// 並びは server-suggest.js。選ぶと欄に入り、既存の下見（runServerPreview）が動く。
// 日本語入力の変換中も input は届くので、名前で引ける（Enter で選ぶのは変換を確定したあとだけ）

// build-shell.mjs が ?v= を付けて差し替える（WKWebView のキャッシュ対策。launcher.js などと同じ）
const SERVER_LIST_URL = '/data/server-list.json';
let serverListPromise = null;

function loadServerList() {
	serverListPromise ??= fetch(SERVER_LIST_URL)
		.then((r) => (r.ok ? r.json() : null))
		.then((data) => (Array.isArray(data?.servers) ? data.servers : []))
		.catch(() => {
			serverListPromise = null; // 読めなければ次の入力でもう一度試す
			return [];
		});
	return serverListPromise;
}

/** 台帳（ログイン済み）のサーバー。候補で最上位に出す */
function ledgerServers() {
	const seen = new Set();
	const list = [];
	for (const entry of loadAccounts()) {
		let host;
		try { host = new URL(entry.instanceUrl).host; } catch { continue; }
		if (seen.has(host)) continue;
		seen.add(host);
		list.push({ h: host });
	}
	return list;
}

function setupServerSuggest() {
	if (serverSuggestEl == null) return;
	let items = [];
	let active = -1;
	let seq = 0;
	// 候補を選んで欄を書き換えた直後の input では開き直さない
	let suppressNext = false;

	const optionId = (i) => `server-suggest-${i}`;

	const close = () => {
		seq += 1;
		items = [];
		active = -1;
		serverSuggestEl.hidden = true;
		serverSuggestEl.replaceChildren();
		instanceInput.setAttribute('aria-expanded', 'false');
		instanceInput.removeAttribute('aria-activedescendant');
	};

	const setActive = (i) => {
		active = i;
		for (const [index, el] of Array.from(serverSuggestEl.children).entries()) {
			const on = index === i;
			el.classList.toggle('is-active', on);
			el.setAttribute('aria-selected', on ? 'true' : 'false');
			if (on) el.scrollIntoView({ block: 'nearest' });
		}
		if (i >= 0) instanceInput.setAttribute('aria-activedescendant', optionId(i));
		else instanceInput.removeAttribute('aria-activedescendant');
	};

	const choose = (i) => {
		const item = items[i];
		if (item == null) return;
		const { username } = suggestQueryOf(instanceInput.value);
		close();
		suppressNext = true;
		// 欄を書き換えて下見し直す（`@user@host` から選んだときはユーザー名の欄へ分ける）
		replaceServerInput(item.host, username ?? undefined);
		suppressNext = false;
		if (signinUsernameInput.value.trim() === '') signinUsernameInput.focus();
	};

	const render = (list) => {
		items = list;
		active = -1;
		serverSuggestEl.replaceChildren();
		instanceInput.removeAttribute('aria-activedescendant');
		if (list.length === 0) {
			serverSuggestEl.hidden = true;
			instanceInput.setAttribute('aria-expanded', 'false');
			return;
		}
		for (const [i, item] of list.entries()) {
			const li = document.createElement('li');
			li.id = optionId(i);
			li.className = 'server-suggest-option';
			li.setAttribute('role', 'option');
			li.setAttribute('aria-selected', 'false');
			const main = document.createElement('span');
			main.className = 'server-suggest-main';
			const name = document.createElement('span');
			name.className = 'server-suggest-name';
			name.textContent = item.name;
			const host = document.createElement('span');
			host.className = 'server-suggest-host';
			host.textContent = item.host;
			main.append(name);
			// 名前が分からないサーバー（台帳にだけある開発用など）はホストを二度出さない
			if (item.name !== item.host) main.append(host);
			const side = document.createElement('span');
			side.className = 'server-suggest-side';
			side.textContent = item.known ? 'ログイン済み' : formatUsers(item.users);
			if (item.known) side.classList.add('is-known');
			li.append(main, side);
			// 押したときに欄からフォーカスが外れない（blur で閉じない）ようにする
			li.addEventListener('pointerdown', (event) => event.preventDefault());
			li.addEventListener('mousedown', (event) => event.preventDefault());
			li.addEventListener('click', () => choose(i));
			serverSuggestEl.append(li);
		}
		serverSuggestEl.hidden = false;
		instanceInput.setAttribute('aria-expanded', 'true');
	};

	let inputDebounceTimer = null;
	const update = async () => {
		const raw = instanceInput.value;
		const { query } = suggestQueryOf(raw);
		if (query === '') {
			close();
			return;
		}
		const mySeq = ++seq;
		const servers = await loadServerList();
		// 待っている間に入力が変わったら、新しい入力の結果だけを出す
		if (mySeq !== seq || document.activeElement !== instanceInput) return;
		const list = suggestServers(raw, servers, { known: ledgerServers() });
		// 欄の値がそのまま 1 件目と同じなら、選び終えたものとして出さない
		if (list.length === 1 && list[0].host.toLowerCase() === query) {
			close();
			return;
		}
		render(list);
	};

	instanceInput.addEventListener('input', () => {
		if (suppressNext) return;
		if (inputDebounceTimer != null) window.clearTimeout(inputDebounceTimer);
		if (instanceInput.value.trim() === '') {
			close();
			return;
		}
		inputDebounceTimer = window.setTimeout(() => {
			inputDebounceTimer = null;
			update();
		}, 80);
	});
	// 欄を開いたら一覧を読み始める（最初の候補を待たせない）
	instanceInput.addEventListener('focus', () => {
		loadServerList();
		if (instanceInput.value.trim() !== '' && serverSuggestEl.hidden) update();
	});
	instanceInput.addEventListener('blur', close);
	instanceInput.addEventListener('keydown', (event) => {
		// 日本語入力の変換中の Enter・矢印は IME のもの
		if (event.isComposing || event.keyCode === 229) return;
		if (serverSuggestEl.hidden || items.length === 0) {
			if (event.key === 'ArrowDown' && instanceInput.value.trim() !== '') {
				event.preventDefault();
				update();
			}
			return;
		}
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			setActive(active + 1 >= items.length ? 0 : active + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			setActive(active <= 0 ? items.length - 1 : active - 1);
		} else if (event.key === 'Enter') {
			if (active >= 0) {
				event.preventDefault();
				choose(active);
			}
		} else if (event.key === 'Escape') {
			event.preventDefault();
			close();
		}
	});
}

// よくある質問のパネル（dialog）。画面の上に重ねて開き、ログイン・新規登録のボタンを動かさない。
// showModal なので Esc で閉じ、フォーカスはパネルの中に留まり、閉じると「よくある質問」のボタンへ戻る
function setupFaqDialog() {
	const dialog = document.getElementById('faq-dialog');
	const openButton = document.getElementById('faq-open');
	const closeButton = document.getElementById('faq-close');
	if (dialog == null || openButton == null || closeButton == null) return;
	// 閉じたときにフォーカスを戻す先（開いたボタン）
	let opener = openButton;
	/** パネルを開く。itemId を渡すと、その質問だけを開いた状態で見せる */
	const openFaq = (from, itemId) => {
		opener = from;
		const target = itemId == null ? null : document.getElementById(itemId);
		if (target != null) {
			for (const item of dialog.querySelectorAll('details')) item.open = item === target;
		}
		if (typeof dialog.showModal === 'function') dialog.showModal();
		else dialog.setAttribute('open', '');
		if (target != null) {
			target.scrollIntoView({ block: 'nearest' });
			target.querySelector('summary')?.focus();
		} else {
			// 開いたら閉じるボタンに置く（スクリーンリーダーで最初に閉じ方が分かるように）
			closeButton.focus();
		}
	};
	openButton.addEventListener('click', () => openFaq(openButton));
	// 入力画面の「パスキー認証は不可能です」の横の i マーク: パスキーの質問を開いた状態で出す
	const passkeyInfo = document.getElementById('passkey-info');
	passkeyInfo?.addEventListener('click', () => openFaq(passkeyInfo, 'faq-passkey'));
	// captcha のあるサーバーで確認コードの欄に添える注記の i マーク: captcha の質問を開く
	const captchaInfo = document.getElementById('captcha-info');
	captchaInfo?.addEventListener('click', () => openFaq(captchaInfo, 'faq-captcha'));
	closeButton.addEventListener('click', () => dialog.close());
	// 背景（パネルの外）のタップで閉じる。パネルの中のクリックは dialog 自身には届かない
	// （.faq-sheet が dialog の中身を覆っているため、target が dialog なら外側）
	dialog.addEventListener('click', (event) => {
		if (event.target === dialog) dialog.close();
	});
	dialog.addEventListener('close', () => opener.focus());
}

// ログインのタブの最初の画面だけ、ボタンを画面の縦の中央あたりに置く配置にする
// （入力画面やほかのタブは上詰めのまま。launcher.css の #launcher.is-connect-start）
function updateCenteredLayout() {
	launcherEl.classList.toggle('is-connect-start', currentTab === 'connect' && !connectStartEl.hidden);
}

// ---- システムメッセージのタブ（2026-12-06 オーナー依頼） ----------------------
// System Message のトーストの控え（system-messages.js）と、チェンジログ（www/changelog.json。build-shell.mjs が
// CHANGELOG.md から作る）を、タブの中の切り替えで見せる。アプリの更新の知らせには「›」を付け、押すとその版の
// チェンジログへ移る

let changelogPromise = null;
let variantChangelogPromise = null;
let currentSubtab = 'inbox';

function loadChangelog() {
	changelogPromise ??= fetch('/changelog.json')
		.then((res) => (res.ok ? res.json() : []))
		.then((list) => (Array.isArray(list) ? list : []))
		.catch(() => []);
	return changelogPromise;
}

// フォーク・バージョンの更新ログ（www/changelog-variants.json。配信のスクリプトが自動で作る。Plan 0024）。無い版（2.0.5 まで）では空
function loadVariantChangelog() {
	variantChangelogPromise ??= fetch('/changelog-variants.json')
		.then((res) => (res.ok ? res.json() : []))
		.then(normalizeVariantEntries)
		.catch(() => []);
	return variantChangelogPromise;
}

const messageTimeFormat = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function selectSubtab(name, scrollToId) {
	currentSubtab = name;
	const inbox = document.getElementById('system-message-list');
	const changelog = document.getElementById('changelog-list');
	const variantLog = document.getElementById('variant-changelog-list');
	inbox.hidden = name !== 'inbox';
	changelog.hidden = name !== 'changelog';
	if (variantLog != null) variantLog.hidden = name !== 'variants';
	for (const button of tabMessagesEl.querySelectorAll('.launcher-subtab')) {
		button.classList.toggle('is-active', button.dataset.subtab === name);
		button.setAttribute('aria-pressed', String(button.dataset.subtab === name));
	}
	if (scrollToId != null) {
		const target = document.getElementById(scrollToId);
		if (target != null) {
			target.scrollIntoView({ block: 'start', behavior: 'smooth' });
			target.classList.remove('is-highlighted');
			// 付け直しでアニメーションをもう一度動かす
			void target.offsetWidth;
			target.classList.add('is-highlighted');
		}
	} else {
		tabMessagesEl.scrollIntoView({ block: 'start' });
	}
}

async function renderSystemMessagesTab() {
	if (!tabMessagesEl.dataset.bound) {
		tabMessagesEl.dataset.bound = '1';
		tabMessagesEl.querySelector('.launcher-subtabs').addEventListener('click', (event) => {
			const button = event.target.closest('.launcher-subtab');
			if (button != null) selectSubtab(button.dataset.subtab);
		});
	}
	const [entries, variantEntries, bundle, assets] = await Promise.all([
		loadChangelog(),
		loadVariantChangelog(),
		assetsPromise.catch(() => null).then(() => bundleInfo()).catch(() => ({ version: null })),
		assetsPromise.catch(() => null),
	]);
	const currentVersion = bundle?.version ?? null;
	const nativeVersion = typeof currentVersion === 'string' ? currentVersion.split('+')[0] : null;
	renderChangelogList(entries, currentVersion, nativeVersion);
	renderVariantChangelogList(variantEntries, currentVersion, effectiveVariantLabels(assets));
	renderSystemMessageList(entries, variantEntries);
	selectSubtab(currentSubtab);
}

function renderSystemMessageList(entries, variantEntries = []) {
	const listEl = document.getElementById('system-message-list');
	listEl.textContent = '';
	const messages = loadSystemMessages(localStorage);
	if (messages.length === 0) {
		const empty = document.createElement('p');
		empty.className = 'system-message-empty';
		empty.textContent = 'まだメッセージはありません。画面の上に一時的に出たお知らせ（System Message）が、ここに残ります。';
		listEl.appendChild(empty);
		return;
	}
	for (const message of messages) {
		// フォーク・バージョンの更新の控え（log: 'variants'）は、フォーク・バージョンの更新ログの項目へ移る（Plan 0024）
		const isVariantLog = message.log === 'variants';
		const entry = message.version == null ? null
			: isVariantLog ? findVariantChangelogEntry(variantEntries, message.version) : findChangelogEntry(entries, message.version);
		const item = document.createElement(entry == null ? 'div' : 'button');
		item.className = 'system-message';
		const icon = document.createElement('img');
		icon.src = '/ririca-icon.png';
		icon.alt = '';
		const text = document.createElement('div');
		text.className = 'system-message-text';
		const time = document.createElement('time');
		const at = new Date(message.at);
		time.dateTime = at.toISOString();
		time.textContent = messageTimeFormat.format(at);
		const body = document.createElement('p');
		body.textContent = message.body;
		text.append(time, body);
		item.append(icon, text);
		if (entry != null) {
			item.type = 'button';
			item.classList.add('has-link');
			item.setAttribute('aria-label', `${message.body}（チェンジログを見る）`);
			const chevron = document.createElement('span');
			chevron.className = 'system-message-chevron';
			chevron.setAttribute('aria-hidden', 'true');
			chevron.textContent = '›';
			item.appendChild(chevron);
			item.addEventListener('click', () => selectSubtab(isVariantLog ? 'variants' : 'changelog', entry.id));
		}
		listEl.appendChild(item);
	}
}

function renderChangelogList(entries, currentVersion, nativeVersion) {
	const listEl = document.getElementById('changelog-list');
	listEl.textContent = '';
	if (entries.length === 0) {
		const empty = document.createElement('p');
		empty.className = 'system-message-empty';
		empty.textContent = 'チェンジログを読み込めませんでした。';
		listEl.appendChild(empty);
		return;
	}
	// CHANGELOG.md は新しい順に書いてあるので、そのまま並べる（日付ごとに見出しを 1 つ）
	let lastDate = null;
	for (const entry of entries) {
		if (entry.date !== lastDate) {
			lastDate = entry.date;
			const heading = document.createElement('h3');
			heading.className = 'changelog-date';
			heading.textContent = entry.date ?? '';
			listEl.appendChild(heading);
		}
		const card = document.createElement('section');
		card.className = 'changelog-entry';
		card.id = entry.id;
		const title = document.createElement('h4');
		title.textContent = changelogEntryTitle(entry, nativeVersion);
		if (changelogEntryMatches(entry, currentVersion)) {
			const badge = document.createElement('span');
			badge.className = 'changelog-current';
			badge.textContent = 'お使いの版';
			title.append(' ', badge);
		}
		const list = document.createElement('ul');
		for (const text of entry.items ?? []) {
			const li = document.createElement('li');
			li.textContent = text;
			list.appendChild(li);
		}
		card.append(title, list);
		listEl.appendChild(card);
	}
}

/** フォーク・バージョンの更新ログ（新しい順。日付ごとに見出しを 1 つ）。今の版で配った項目に「お使いの版」を付ける */
function renderVariantChangelogList(entries, currentVersion, labels) {
	const listEl = document.getElementById('variant-changelog-list');
	if (listEl == null) return;
	listEl.textContent = '';
	if (entries.length === 0) {
		const empty = document.createElement('p');
		empty.className = 'system-message-empty';
		empty.textContent = 'フォーク・バージョンの更新はまだありません。';
		listEl.appendChild(empty);
		return;
	}
	let lastDate = null;
	for (const entry of entries) {
		if (entry.date !== lastDate) {
			lastDate = entry.date;
			const heading = document.createElement('h3');
			heading.className = 'changelog-date';
			heading.textContent = entry.date;
			listEl.appendChild(heading);
		}
		const card = document.createElement('section');
		card.className = 'changelog-entry';
		card.id = entry.id;
		if (typeof currentVersion === 'string' && entry.versions.includes(currentVersion)) {
			const title = document.createElement('h4');
			const badge = document.createElement('span');
			badge.className = 'changelog-current';
			badge.textContent = 'お使いの版';
			title.append(badge);
			card.appendChild(title);
		}
		const list = document.createElement('ul');
		for (const change of entry.changes) {
			const li = document.createElement('li');
			li.textContent = describeVariantChange(change, labels);
			list.appendChild(li);
		}
		card.appendChild(list);
		listEl.appendChild(card);
	}
}

function selectTab(name) {
	// 別のタブからログインのタブへ移ったときは最初の画面から見せる
	if (name === 'connect' && currentTab !== 'connect') showConnectView('start');
	currentTab = name;
	tabAccountsEl.hidden = name !== 'accounts';
	tabNotifyEl.hidden = name !== 'notify';
	tabConnectEl.hidden = name !== 'connect';
	tabMessagesEl.hidden = name !== 'messages';
	if (name === 'messages') renderSystemMessagesTab();
	for (const button of tabsEl.querySelectorAll('.launcher-tab')) {
		button.classList.toggle('is-active', button.dataset.tab === name);
	}
	updateCenteredLayout();
}

// アカウントが無いときはタブを出さず「ログイン」だけを見せる
function updateLauncherTabs() {
	const hasAccounts = loadAccounts().length > 0;
	tabsEl.hidden = !hasAccounts;
	selectTab(hasAccounts ? currentTab : 'connect');
}

// 台帳のアバター URL を http(s) のものだけ通す（javascript: 等を img に入れない）
function safeAvatarUrlOf(entry) {
	try {
		const u = new URL(entry.avatarUrl ?? '');
		if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
	} catch { /* avatar なし扱い */ }
	return null;
}

// 通知タブ: 文面の既定（全アカウント共通）と、アカウントごとの通知設定を並べる。
// アカウントごとの設定は折りたたみで、見出しにアバター・名前・サーバーを出して
// どのアカウントの設定かが分かるようにする（オーナー要望 2026-12-03）
function renderNotifyList(accounts) {
	notifyListEl.textContent = '';
	if (accounts.length === 0) return;
	const hasPush = accounts.some((a) => a.push != null);
	if (hasPush) {
		notifyListEl.appendChild(buildNotifyDefaultPanel());
	} else {
		const empty = document.createElement('p');
		empty.className = 'notify-note';
		empty.textContent = '通知を受け取れるアカウントがありません。プッシュ通知は、パスワードでログインしたアカウントで受け取れます。';
		notifyListEl.appendChild(empty);
	}

	const heading = document.createElement('h2');
	heading.className = 'notify-list-heading';
	heading.textContent = 'アカウントごとの通知設定';
	notifyListEl.appendChild(heading);

	for (const entry of accounts) {
		const item = document.createElement('details');
		item.className = 'notify-account';
		item.dataset.entryId = entry.id;
		const summary = document.createElement('summary');
		const avatarUrl = safeAvatarUrlOf(entry);
		if (avatarUrl) {
			const avatar = document.createElement('img');
			avatar.className = 'account-avatar';
			avatar.src = avatarUrl;
			avatar.alt = '';
			summary.appendChild(avatar);
		}
		const label = document.createElement('span');
		label.className = 'notify-account-label';
		const name = document.createElement('span');
		name.textContent = entry.name ? `${entry.name}（@${entry.username}）` : `@${entry.username}`;
		const host = document.createElement('span');
		host.className = 'notify-account-host';
		host.textContent = displayHost(entry.instanceUrl);
		label.append(name, host);
		summary.appendChild(label);
		item.appendChild(summary);

		if (entry.push != null) {
			const state = document.createElement('span');
			state.className = 'notify-account-state';
			const renderState = () => {
				const off = entry.notifyFilters?.enabled === false;
				state.textContent = off ? 'オフ' : 'オン';
				state.classList.toggle('is-off', off);
			};
			renderState();
			summary.appendChild(state);
			item.appendChild(buildNotifyPanel(entry));
			item.addEventListener('ririca-notify-saved', renderState);
		} else {
			// MiAuth・手動トークン（または購読に失敗した）アカウントは設定できない理由を出す
			const state = document.createElement('span');
			state.className = 'account-note';
			state.textContent = '通知オフ';
			summary.appendChild(state);
			const note = document.createElement('p');
			note.className = 'notify-note notify-unavailable';
			// パスワードログインなのに購読が無いのは、通知の許可が無いか登録に失敗したとき
			// （アカウントを開くたびに登録を試し直す — bootApp の ensurePushSubscription）
			note.textContent = entry.tokenKind === 'native' && !entry.pushUnavailable
				? 'この端末では、まだ通知を受け取る登録ができていません。端末の設定で MissRirica の通知を許可してから、「アカウント」タブでこのアカウントを開き直すと登録します。'
				: 'このアカウントはプッシュ通知を受け取れないログイン方法で追加されています。「ログイン」タブからパスワードでログインし直すと、通知を受け取れるようになります。';
			item.appendChild(note);
		}
		notifyListEl.appendChild(item);
	}
}

// 通知タブを開き、指定アカウント（無ければ通知を受け取れる最初のアカウント）の設定を展開する。
// アカウント行の🔔と、Misskey の設定画面からの導線（__ririca.openNotificationSettings）が使う
function openNotifySettingsFor(entryId) {
	selectTab('notify');
	const byId = entryId != null
		? notifyListEl.querySelector(`.notify-account[data-entry-id="${window.CSS.escape(entryId)}"]`)
		: null;
	// :has() は古い Android WebView で使えないため、JS で探す
	const items = [...notifyListEl.querySelectorAll('.notify-account')];
	const item = byId ?? items.find((el) => el.querySelector('.notify-panel') != null) ?? items[0];
	if (item == null) return;
	item.open = true;
	item.scrollIntoView({ block: 'start' });
}

// アカウントを切り替えてリロードする前に、切り替え先で開けない見込みの画面（アンテナ・リスト・チャットのルーム、
// 別のサーバーならノートやユーザーも）にいたらタイムラインへ戻す（account-switch.js。2026-12-05 オーナーの提案）
function leaveAccountPrivatePage(toId) {
	try {
		const accounts = loadAccounts();
		const fromId = localStorage.getItem(ACTIVE_KEY);
		const visitorInstance = sessionStorage.getItem(VISITOR_KEY);
		const fromInstanceUrl = visitorInstance ?? accounts.find((a) => a.id === fromId)?.instanceUrl ?? null;
		const toInstanceUrl = accounts.find((a) => a.id === toId)?.instanceUrl ?? null;
		const currentPath = `${location.pathname}${location.search}${location.hash}`;
		const next = pathAfterAccountSwitch({
			currentPath,
			fromInstanceUrl,
			toInstanceUrl,
			sameAccount: visitorInstance == null && fromId === toId,
		});
		if (next !== currentPath) history.replaceState(null, '', next);
	} catch { /* 判断できなければ今の画面のまま開き直す */ }
}

// 台帳のアカウントを使用中にして Misskey を開く（切替はリロード方式。今の URL のまま開き直すので、
// Misskey の設定画面から来たときはその画面へ戻る。切り替え先で開けない画面ならタイムラインへ戻す）
function openAccount(entryId) {
	document.activeElement?.blur?.();
	leaveAccountPrivatePage(entryId);
	localStorage.setItem(ACTIVE_KEY, entryId);
	sessionStorage.removeItem(VISITOR_KEY);
	location.reload();
}

// アカウント・通知タブの下端の「Misskey に戻る」。使用中のアカウントで開き直す。
// 使用中のアカウントが無い（アカウントゼロ・起動に失敗して外れた）ときは出さない
function buildReturnToMisskey(accounts, activeId) {
	const entry = accounts.find((a) => a.id === activeId);
	if (entry == null) return null;
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'launcher-secondary launcher-return';
	const title = document.createElement('span');
	title.textContent = 'Misskey に戻る';
	const who = document.createElement('span');
	who.className = 'launcher-return-account';
	who.textContent = `@${entry.username} · ${displayHost(entry.instanceUrl)}`;
	button.append(title, who);
	button.addEventListener('click', () => openAccount(entry.id));
	// 一覧が長いときに画面の下端へ貼り付ける帯（launcher.css の .launcher-return-bar）
	const bar = document.createElement('div');
	bar.className = 'launcher-return-bar';
	bar.appendChild(button);
	return bar;
}

function renderAccountList() {
	const accounts = loadAccounts();
	const activeId = localStorage.getItem(ACTIVE_KEY);
	accountsEl.textContent = '';
	accountsEl.hidden = accounts.length === 0;
	renderNotifyList(accounts);
	const notifyReturn = buildReturnToMisskey(accounts, activeId);
	if (notifyReturn != null) notifyListEl.appendChild(notifyReturn);
	// アカウントが無い（初回）ときはアカウント一覧が出ないので、エラー報告のパネルをフッターの上に置く。
	// 既定オンの案内で「Riricaメニューの『エラーの自動収集』でオフにできる」と伝えているため、ログイン前にも出す（バグ報告・要望も同じ）
	for (const old of document.querySelectorAll('.notify-default.standalone')) old.remove();
	if (accounts.length === 0) {
		const footer = document.querySelector('.launcher-footer');
		for (const panel of [buildFeedbackPanel(), buildErrorReportingPanel()]) {
			panel.classList.add('standalone');
			footer?.before(panel);
		}
		return;
	}

	accountsEl.appendChild(buildTransferGuide(accounts));
	accountsEl.appendChild(buildFeedbackPanel());
	accountsEl.appendChild(buildErrorReportingPanel());

	// サーバーごとにグルーピングして表示する（必須要項5）
	const byServer = new Map();
	for (const entry of accounts) {
		if (!byServer.has(entry.instanceUrl)) byServer.set(entry.instanceUrl, []);
		byServer.get(entry.instanceUrl).push(entry);
	}

	const serverOrder = [...byServer.keys()];
	for (const [instanceUrl, entries] of byServer) {
		const group = document.createElement('section');
		group.className = 'account-group';

		// サーバー見出し + 並べ替えボタン。この順がアカウントメニュー（fork 側）と
		// 共有シートの一覧の順になる（オーナー要望: メニューの並びは固定で、ここで並べ替える）
		const heading = document.createElement('h2');
		heading.className = 'account-group-heading';
		const headingText = document.createElement('span');
		headingText.textContent = displayHost(instanceUrl);
		heading.appendChild(headingText);
		if (serverOrder.length > 1) {
			const index = serverOrder.indexOf(instanceUrl);
			const mkMove = (label, title, delta) => {
				const button = document.createElement('button');
				button.type = 'button';
				button.className = 'server-move';
				button.textContent = label;
				button.title = title;
				button.setAttribute('aria-label', `${new URL(instanceUrl).host} を${title}`);
				const target = index + delta;
				button.disabled = target < 0 || target >= serverOrder.length;
				button.addEventListener('click', () => {
					moveServer(instanceUrl, delta);
					renderAccountList();
				});
				return button;
			};
			heading.append(mkMove('↑', '上へ', -1), mkMove('↓', '下へ', 1));
		}
		group.appendChild(heading);
		group.appendChild(buildVariantPicker(instanceUrl, entries));

		for (const entry of entries) {
			const row = document.createElement('div');
			row.className = 'account-row' + (entry.id === activeId ? ' is-active' : '');

			const openButton = document.createElement('button');
			openButton.type = 'button';
			openButton.className = 'account-open';
			const safeAvatarUrl = safeAvatarUrlOf(entry);
			if (safeAvatarUrl) {
				const avatar = document.createElement('img');
				avatar.className = 'account-avatar';
				avatar.src = safeAvatarUrl;
				avatar.alt = '';
				openButton.appendChild(avatar);
			}
			const label = document.createElement('span');
			label.className = 'account-name';
			label.textContent = entry.name ? `${entry.name}（@${entry.username}）` : `@${entry.username}`;
			openButton.appendChild(label);
			if (entry.id === activeId) {
				const badge = document.createElement('span');
				badge.className = 'account-badge';
				badge.textContent = '使用中';
				openButton.appendChild(badge);
			}
			if (entry.tokenKind === 'miauth' || entry.pushUnavailable) {
				const note = document.createElement('span');
				note.className = 'account-note';
				note.textContent = '通知オフ';
				note.title = 'このログイン方法ではプッシュ通知を受け取れません。パスワードでログインし直すと有効になります';
				openButton.appendChild(note);
			}
			// 押せる行であることの合図（右端の ›）。名前を削らないよう記号だけにし、
			// 意味は一覧の上の 1 行と読み上げ用の名前で伝える
			const go = document.createElement('span');
			go.className = 'account-go';
			go.setAttribute('aria-hidden', 'true');
			go.textContent = '›';
			openButton.appendChild(go);
			openButton.setAttribute('aria-label', `${label.textContent} で開く${entry.id === activeId ? '（使用中）' : ''}`);
			openButton.addEventListener('click', () => openAccount(entry.id));
			row.appendChild(openButton);

			// 通知設定は relay に購読があるアカウントだけ（MiAuth・手動トークンは購読不可）。
			// 設定そのものは「通知」タブにあり、🔔はそのアカウントの設定へ移る近道
			if (entry.push != null) {
				const notifyButton = document.createElement('button');
				notifyButton.type = 'button';
				notifyButton.className = 'account-notify';
				notifyButton.textContent = '🔔';
				notifyButton.setAttribute('aria-label', `@${entry.username} の通知設定を開く`);
				notifyButton.title = '通知設定を開く';
				notifyButton.addEventListener('click', () => openNotifySettingsFor(entry.id));
				row.appendChild(notifyButton);
			}

			const deleteButton = document.createElement('button');
			deleteButton.type = 'button';
			deleteButton.className = 'account-delete';
			deleteButton.textContent = '✕';
			deleteButton.setAttribute('aria-label', 'このアカウントを削除');
			deleteButton.addEventListener('click', async () => {
				if (await confirmDialog(`@${entry.username}（${new URL(entry.instanceUrl).host}）を一覧から削除しますか？`, { okLabel: '削除' })) {
					unsubscribePush(entry).finally(() => {
						removeAccount(entry.id);
						renderAccountList();
						updateLauncherTabs(); // 最後の1件を消したら「ログイン」へ切り替える
					});
				}
			});
			row.appendChild(deleteButton);

			group.appendChild(row);
		}
		accountsEl.appendChild(group);
	}

	const accountsReturn = buildReturnToMisskey(accounts, activeId);
	if (accountsReturn != null) accountsEl.appendChild(accountsReturn);
}

// トークンでログインして台帳へ保存する（手入力・MiAuth・パスワードログインの共通経路）。
// tokenKind: 'native'（パスワードログイン） / 'miauth' / 'manual'（手入力。種別は判定不能）
async function loginWithToken(instanceUrl, token, tokenKind) {
	// トークンの有効性を確認しつつ、自分のユーザー情報を得る
	// misskey.io などで WebView の fetch が「Failed to fetch」になる報告があったため、
	// ネイティブでは CapacitorHttp で送る（2026-12-04）
	const { status, json: me } = await shellPost({
		url: `${instanceUrl}/api/i`, body: { i: token }, label: 'アカウントの確認（/api/i）',
	});
	if (status < 200 || status >= 300) {
		throw new Error(me?.error?.message ?? `認証に失敗しました（HTTP ${status}）`);
	}
	if (typeof me?.id !== 'string' || typeof me?.username !== 'string') {
		throw new Error('Misskey サーバーの応答ではないようです。サーバー名を確認してください。');
	}
	const entry = toEntry(instanceUrl, { ...me, token });
	entry.tokenKind = tokenKind;
	// 接続先の版から frontend variant を自動推奨して記録する（失敗時は未設定 = 既定）
	try {
		const assets = await assetsPromise;
		// 同じサーバーで動作バージョンを手で選んでいれば、それを引き継ぐ
		const manual = loadAccounts().find((a) => a.instanceUrl === instanceUrl && a.frontendVariantManual === true);
		if (manual?.frontendVariant != null && (assets.variants[manual.frontendVariant] != null || serverCatalog()?.variants?.[manual.frontendVariant] != null)) {
			entry.frontendVariant = manual.frontendVariant;
			entry.frontendVariantManual = true;
		} else {
			// 保存してよい variant が無い（規則が指したフォークを catalog を得ずに判定した）ときは未設定のままにし、次の起動で判定し直す
			const recommended = await detectVariant(instanceUrl, assets);
			if (recommended?.save != null) entry.frontendVariant = recommended.save;
		}
	} catch { /* 推奨に失敗しても接続は続行する */ }
	// 再ログインで同じアカウントを上書きする場合、旧購読を引き継ぐ（二重購読を防ぐ）。
	// pushUnavailable は引き継がない（トークン種別が変わって通るようになりうるため）
	const previous = loadAccounts().find((a) => a.id === entry.id);
	if (previous?.push != null) entry.push = previous.push;
	// MissRirica に初めて追加したアカウントは、次の起動でヒントとコツ・初期設定ウィザードを
	// 済み扱いにする（再ログインでは付けない。オーナー要望 2026-12-02）
	if (previous == null) entry.skipOnboardingOnce = true;
	// native でログイン済み + 購読ありのアカウントを miauth / manual で再ログインしても
	// 格下げしない: 購読の更新・解除にはネイティブトークンが要る（レビュー M1）
	if (previous?.tokenKind === 'native' && tokenKind !== 'native' && previous.push != null) {
		entry.account.token = previous.account.token;
		entry.tokenKind = 'native';
	}
	upsertAccount(entry);
	localStorage.setItem(ACTIVE_KEY, entry.id);
	sessionStorage.removeItem(VISITOR_KEY);
	// 通知の許可は、アカウントを台帳に加えたこの時点で求める（アカウントゼロの起動では求めない）。
	// パスワードログインは下の購読（subscribePush）の中で求める。MiAuth・トークンのアカウントは
	// 購読できないが、ログインの直後に許可を確かめておく（ダイアログは OS が未確認のときだけ出る）
	if (entry.tokenKind !== 'native') await requestNotificationPermission();
	// 通知の購読（権限ダイアログが出るため、リロード前に待つ）。購読済みならトークン確認のみ
	await ensurePushSubscription(entry);
}

// ---- パスワードログイン ------------------------------------------------------
// sw/register（secure: true）を通すにはネイティブセッショントークンが要る。
// signin-flow は応答の CORS が自オリジン固定（SigninApiService）でブラウザ fetch では
// 読めないため、ネイティブ HTTP（CapacitorHttp — CORS の外側で動く）で呼ぶ

async function signinFlowRequest(instanceUrl, body) {
	// Web（開発プレビュー）は fetch。CORS 制限があるため同一オリジン構成でのみ成立する
	return shellPost({ url: `${instanceUrl}/api/signin-flow`, body, label: 'ログイン（/api/signin-flow）' });
}

// 古い /api/signin（signin-flow の無いサーバー。Misskey 2024.9 まで・Cluckey などの Calckey 系。2026-12-20、Plan 0018）
async function legacySigninRequest(instanceUrl, body) {
	return shellPost({ url: `${instanceUrl}/api/signin`, body, label: 'ログイン（/api/signin）' });
}

const TWO_FACTOR_CODE_MESSAGE = '2 段階認証の確認コードを入力して、もう一度「ログイン」を押してください。';

// 失敗のあと、この時間はログインを送らない（連打で signin-flow の回数制限 — IP ごとに 1 時間 10 回・
// 1 秒に 1 回。成功も数える — を使い切らないように）。失敗しても自動では送り直さない
const SIGNIN_COOLDOWN_MS = 1500;
let signinInFlight = false;
let signinCooldownUntil = 0;

function hideCaptchaHelp() {
	captchaHelpEl.hidden = true;
	captchaHelpEl.replaceChildren();
}

/**
 * captcha に引っかかったときの案内（2 段階認証の設定と MiAuth）を、ログインのボタンのすぐ上に出す。
 * 2 段階認証を設定したアカウントは captcha を求められない（SigninApiService）ので、設定すれば
 * パスワードと確認コードでログインでき、通知も使える。MiAuth は captcha を通らないが通知を受け取れない
 */
function showCaptchaHelp(instanceUrl) {
	captchaHelpEl.replaceChildren();
	// 確認コードの欄の注記（previewNote）が出ているときは、同じ趣旨の前置きを重ねない（2026-12-07 オーナー指示）。
	// 下見で captcha を見抜けずにサーバーに断られたときだけ前置きを出す
	if (!captchaOtpMode) {
		const lead = document.createElement('p');
		lead.className = 'captcha-help-lead';
		lead.textContent = CAPTCHA_GUIDE.lead;
		captchaHelpEl.append(lead);
	}

	const option = (label, note, { strong = false, external = false, onClick }) => {
		const box = document.createElement('div');
		box.className = 'captcha-help-option';
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'launcher-secondary';
		button.textContent = label;
		if (external) {
			const arrow = document.createElement('span');
			arrow.setAttribute('aria-hidden', 'true');
			arrow.textContent = ' ↗';
			button.append(arrow);
		}
		button.addEventListener('click', onClick);
		const p = document.createElement('p');
		p.className = 'captcha-help-note';
		if (strong) {
			const s = document.createElement('strong');
			s.textContent = note;
			p.append(s);
		} else {
			p.textContent = note;
		}
		box.append(button);
		if (note != null) box.append(p);
		captchaHelpEl.append(box);
	};
	// 確認コードの欄の注記が出ているときは、2 段階認証の説明は注記で足りている（2026-12-07 オーナー指示）
	option(CAPTCHA_GUIDE.twoFactorLabel, captchaOtpMode ? null : CAPTCHA_GUIDE.twoFactorNote, {
		external: true,
		// 外部ブラウザで開く（_blank は Capacitor がシステムブラウザへ逃がす。MiAuth と同じ）
		onClick: () => window.open(securitySettingsUrl(instanceUrl), '_blank', 'noopener'),
	});
	option(CAPTCHA_GUIDE.miauthLabel, CAPTCHA_GUIDE.miauthNote, {
		strong: true,
		onClick: () => {
			hideCaptchaHelp();
			// 既存の MiAuth の流れに乗せる（承認待ちの表示とキャンセルは「ほかの方法でログイン」の中のボタンが持つ）
			const alt = miauthButton.closest('details');
			if (alt != null) alt.open = true;
			if (miauthButton.dataset.waiting !== '1') handleMiauth();
			miauthButton.scrollIntoView({ block: 'center', behavior: 'smooth' });
		},
	});
	captchaHelpEl.hidden = false;
	captchaHelpEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function handlePasswordSignin() {
	// Enter キーやフォームの submit からも呼ばれるので、ボタンの disabled だけに頼らず止める
	if (signinInFlight || Date.now() < signinCooldownUntil) return;
	signinInFlight = true;
	errorEl.hidden = true;
	hideCaptchaHelp();
	signinButton.disabled = true;
	// サーバーに送って断られたとき（確認コードの入力を求められたときを除く）は少し間を置く
	let cooldown = false;
	try {
		if (instanceInput.value.trim() === '') throw new Error('サーバーを入力してください。');
		const instanceUrl = normalizeInstanceUrl(instanceInput.value.trim());
		const username = signinUsernameInput.value.trim().replace(/^@/, '');
		const password = signinPasswordInput.value;
		if (username === '' || password === '') throw new Error('ユーザー名とパスワードを入力してください。');
		const body = { username, password };
		const otp = signinOtpInput.value.trim();
		// captcha のサーバーでは確認コードを必須にする（2026-12-07 オーナー判断）。2 段階認証なしのパスワードログインは
		// captcha で必ず止まるので送らない。2024.10 より前の版は captcha なしで通ることがあるが、実装漏れの類なので頼らない
		if (captchaOtpMode && otp === '') {
			signinOtpRow.hidden = false;
			signinOtpInput.focus();
			showCaptchaHelp(instanceUrl);
			return;
		}
		if (otp !== '') body.token = otp;

		const { status, json } = await signinFlowRequest(instanceUrl, body);
		cooldown = true;
		if (isSigninFlowMissing(status, json)) {
			// signin-flow の無いサーバーは古い /api/signin で送り直す（同じ username・password・token。captcha は確かめられない）
			const legacy = interpretLegacySignin({ ...(await legacySigninRequest(instanceUrl, body)), otpSent: otp !== '' });
			if (legacy.kind === 'ok') {
				cooldown = false;
				await loginWithToken(instanceUrl, legacy.token, 'native');
				location.reload();
				return;
			}
			if (legacy.kind === 'need-code') {
				cooldown = false;
				signinOtpRow.hidden = false;
				signinOtpInput.focus();
				throw new Error(TWO_FACTOR_CODE_MESSAGE);
			}
			throw new Error(legacy.failure.message);
		}
		if (json?.finished === true && typeof json.i === 'string') {
			cooldown = false;
			await loginWithToken(instanceUrl, json.i, 'native');
			location.reload();
			return;
		}
		// 2 段階認証: signin-flow は確認コード（token）なしだと next: 'totp' を返す。
		// パスキー（セキュリティキー）も登録したアカウントでは 'passkey' を返すが、Misskey は
		// 認証アプリを有効にしないとパスキーを登録できない（i/2fa/register-key）ため、
		// 本家 Web の「確認コードを使う」と同じく password + token で送り直せば通る
		// （SigninApiService は token があればパスキーより先に TOTP で検証する）
		if (json?.finished === false && (json.next === 'totp' || json.next === 'passkey')) {
			cooldown = false; // 確認コードを打つ間があるので、ボタンはすぐ押せるままにする
			signinOtpRow.hidden = false;
			signinOtpInput.focus();
			throw new Error(json.next === 'passkey'
				? 'このアカウントにはパスキーが登録されています。アプリではパスキーを使えないため、認証アプリの確認コード（またはバックアップコード）を入力して、もう一度「ログイン」を押してください。'
				: TWO_FACTOR_CODE_MESSAGE);
		}
		// 失敗を言葉にする（error.id・最上位の message・error.message を見る。signin-error.js）。
		// captcha に引っかかったときは、2 段階認証の設定と MiAuth の案内を出す
		const failure = describeSigninFailure({ status, json, otpSent: otp !== '' });
		if (failure.kind === 'captcha') {
			showCaptchaHelp(instanceUrl);
			return;
		}
		throw new Error(failure.message);
	} catch (error) {
		showError(error instanceof TypeError
			? `サーバーに接続できませんでした。サーバー名とネットワークを確認してください。（${error.message}）`
			: String(error?.message ?? error), signinButton);
	} finally {
		signinInFlight = false;
		if (cooldown) {
			signinCooldownUntil = Date.now() + SIGNIN_COOLDOWN_MS;
			window.setTimeout(() => {
				signinButton.disabled = false;
			}, SIGNIN_COOLDOWN_MS);
		} else {
			signinButton.disabled = false;
		}
	}
}

// ---- MiAuth ----------------------------------------------------------------

// MiAuth で求める権限は miauth-permissions.js（tempura のサーバーにだけ独自の権限を足す。2026-12-16、MISSRIRICA-45）

let miauthCancelled = false;

function setMiauthStatus(text) {
	miauthStatusEl.textContent = text ?? '';
	miauthStatusEl.hidden = text == null;
}

// 承認されるまで /api/miauth/{session}/check をポーリングする（約5分でタイムアウト）
async function pollMiauthToken(instanceUrl, session) {
	const deadline = Date.now() + 5 * 60_000;
	let lastError = null;
	while (Date.now() < deadline) {
		if (miauthCancelled) throw new Error('MiAuth ログインをキャンセルしました。');
		try {
			const { json: body } = await shellPost({
				url: `${instanceUrl}/api/miauth/${session}/check`, body: {}, timeoutMs: 10_000, label: 'MiAuth の承認の確認',
			});
			if (body?.ok === true && typeof body.token === 'string') return body.token;
		} catch (error) {
			lastError = error; // ネットワーク一時エラーは次のポーリングへ
		}
		await new Promise((resolve) => window.setTimeout(resolve, 2000));
	}
	throw new Error(`MiAuth の承認を確認できませんでした（5分）。もう一度お試しください。${lastError == null ? '' : `（最後のエラー: ${lastError.message ?? lastError}）`}`);
}

/**
 * MiAuth の権限を決めるための、サーバーの版と variant の手がかり。承認のページを開く前に待たないよう（window.open は
 * 押した操作の中で呼ぶ）、サーバーの欄の下見の結果（/api/meta）と台帳の同じサーバーのアカウントの variant だけを見る。
 * どちらも無ければ空（標準の権限だけを求める）
 */
function miauthServerHint(instanceUrl) {
	const preview = serverPreviewCache.get(instanceUrl);
	const version = preview?.state === 'ok' || preview?.state === 'moved' ? preview.server?.version ?? null : null;
	let variant = null;
	try {
		variant = loadAccounts().find((a) => a.instanceUrl === instanceUrl && typeof a.frontendVariant === 'string')?.frontendVariant ?? null;
	} catch { /* 台帳が読めなければ版だけで見る */ }
	return { version, variant };
}

async function handleMiauth() {
	errorEl.hidden = true;

	// 待機中はキャンセルボタンとして働く
	if (miauthButton.dataset.waiting === '1') {
		miauthCancelled = true;
		return;
	}

	let instanceUrl;
	try {
		const raw = instanceInput.value.trim();
		if (raw === '') throw new Error('サーバーを入力してください。');
		instanceUrl = normalizeInstanceUrl(raw);
	} catch (error) {
		showError(String(error?.message ?? error), miauthButton);
		return;
	}

	miauthCancelled = false;
	miauthButton.dataset.waiting = '1';
	miauthButton.textContent = 'キャンセル';
	connectButton.disabled = true;

	try {
		const session = window.crypto.randomUUID();
		const authUrl = new URL(`/miauth/${session}`, instanceUrl);
		authUrl.searchParams.set('name', 'MissRirica');
		authUrl.searchParams.set('permission', miauthPermissionsFor(miauthServerHint(instanceUrl)).join(','));
		// 外部ブラウザで承認ページを開く（WKWebView / Android WebView の _blank は
		// Capacitor がシステムブラウザへ逃がす。Web で開発中は新しいタブになる）
		window.open(authUrl.href, '_blank', 'noopener');
		setMiauthStatus('ブラウザで内容を確認して「許可」を押し、このアプリに戻ってください…');

		const token = await pollMiauthToken(instanceUrl, session);
		setMiauthStatus('アカウント情報を取得しています…');
		await loginWithToken(instanceUrl, token, 'miauth');
		location.reload();
	} catch (error) {
		showError(error instanceof TypeError
			? `サーバーに接続できませんでした。サーバー名とネットワークを確認してください。（${error.message}）`
			: String(error?.message ?? error), miauthButton);
	} finally {
		setMiauthStatus(null);
		miauthButton.dataset.waiting = '';
		miauthButton.textContent = 'ブラウザで承認してログイン（MiAuth）';
		connectButton.disabled = false;
	}
}

async function handleSubmit(event) {
	event.preventDefault();
	errorEl.hidden = true;
	connectButton.disabled = true;

	try {
		const token = tokenInput.value.trim();

		if (token === '') {
			// フォームの既定 submit（サーバー欄での Enter 等）はプライマリの
			// パスワードログインに流す（パスワードが主、トークンは手動の従）。
			// URL の検証は handlePasswordSignin 側で行い、エラーもそちらのボタン脇に出す
			connectButton.disabled = false;
			await handlePasswordSignin();
			return;
		}
		const instanceUrl = normalizeInstanceUrl(instanceInput.value.trim());
		await loginWithToken(instanceUrl, token, 'manual');
		location.reload();
	} catch (error) {
		showError(error instanceof TypeError
			? `サーバーに接続できませんでした。サーバー名とネットワークを確認してください。（${error.message}）`
			: String(error?.message ?? error), connectButton);
		connectButton.disabled = false;
	}
}

// Riricaメニューの下に今のバンドルの版を出す。押すと更新を確かめる
const bundleVersionEl = document.getElementById('launcher-bundle');
async function renderBundleVersion() {
	if (bundleVersionEl == null) return;
	await assetsPromise.catch(() => null); // startLiveUpdate が版の情報を受け取ってから読む
	const bundle = await bundleInfo();
	// アプリの版は n までの見せ方（2.0.6（更新 3）。Plan 0024、2026-12-18 オーナー回答）。版名そのものは不具合の報告用に小さく添える
	bundleVersionEl.textContent = `アプリの版: ${shellDisplayVersion(bundle.version)}`;
	if (bundle.kind === 'ota' && typeof bundle.version === 'string' && shellDisplayVersion(bundle.version) !== bundle.version) {
		const detail = document.createElement('span');
		detail.className = 'launcher-bundle-detail';
		detail.textContent = bundle.version;
		bundleVersionEl.appendChild(detail);
	}
	storeUpdate().then(renderStoreLine).catch(() => renderStoreLine(null));
	if (bundleVersionEl.dataset.bound) return;
	bundleVersionEl.dataset.bound = '1';
	bundleVersionEl.addEventListener('click', async () => {
		showSystemToast('更新を確かめています…', { record: false });
		const result = await checkForUpdate({ force: true });
		const messages = {
			downloaded: '新しい版を取得しました。アプリを閉じて開き直すと反映されます',
			none: 'お使いの版が最新です',
			skipped: 'この環境では更新を確かめられません',
			error: '更新を確かめられませんでした。通信できるところでもう一度お試しください',
		};
		showSystemToast(messages[result] ?? messages.error);
	});
}

// options.failed: 起動に失敗して戻ってきたとき。この版を「成功」にしない（ライブアップデートの版なら約 10 秒で前の版へ戻る）
function showLauncher(options = {}) {
	// ログインの前に、OTA で取れる variant の一覧と最新の判定の規則を取っておく（取得はしない）
	assetsPromise.then(() => refreshCatalog()).catch(() => {});
	renderAccountList();
	updateLauncherTabs();
	renderBundleVersion();
	if (options.failed !== true) confirmAppReady();
	launcherEl.hidden = false;
	connectButton.disabled = false;
	if (!formEl.dataset.bound) {
		formEl.dataset.bound = '1';
		tabsEl.addEventListener('click', (event) => {
			const button = event.target.closest('.launcher-tab');
			if (button != null) selectTab(button.dataset.tab);
		});
		formEl.addEventListener('submit', handleSubmit);
		miauthButton.addEventListener('click', handleMiauth);
		signinButton.addEventListener('click', handlePasswordSignin);
		// 新規ユーザー登録はサーバーごとに Web で行うので、サーバー一覧の外部サイトを開く。
		// MiAuth と同じく _blank は Capacitor がシステムブラウザへ逃がす
		signupButton.addEventListener('click', () => {
			window.open(SIGNUP_GUIDE_URL, '_blank', 'noopener');
		});
		// ログインのタブの中の画面切り替え。戻るときは MiAuth の承認待ちも打ち切る
		loginStartButton.addEventListener('click', () => showConnectView('signin'));
		connectBackButton.addEventListener('click', () => {
			if (miauthButton.dataset.waiting === '1') miauthCancelled = true;
			showConnectView('start');
		});
		setupFaqDialog();
		setupServerPreview();
		setupServerSuggest();
		// パスワード欄での Enter がフォーム submit（トークン経路）に流れないようにする
		for (const el of [signinUsernameInput, signinPasswordInput, signinOtpInput]) {
			el.addEventListener('keydown', (event) => {
				if (event.key === 'Enter') {
					event.preventDefault();
					handlePasswordSignin();
				}
			});
		}
		// 接続先やユーザー名を変えたら 2FA の確認コードは無効（別ユーザーへの誤送信防止 — レビュー L8）。
		// captcha のあるサーバーで最初から出している欄は、ユーザー名を変えても値だけを消して出したままにする
		// （サーバーを変えたときは下見し直すまで閉じる。setCaptchaOtpMode）
		instanceInput.addEventListener('input', () => {
			signinOtpInput.value = '';
			setCaptchaOtpMode(false);
			signinOtpRow.hidden = true;
		});
		signinUsernameInput.addEventListener('input', () => {
			signinOtpInput.value = '';
			signinOtpRow.hidden = !captchaOtpMode;
		});
		// サーバーを変えたら、前のサーバーの captcha の案内は消す
		instanceInput.addEventListener('input', hideCaptchaHelp);
	}
}

// ---- エントリポイント -------------------------------------------------------

migrateLegacy();
installIdbLostReload();

// `?launcher`（開発用）または __ririca.openLauncher() のフラグでランチャを強制表示する
const forceLauncher = new URLSearchParams(location.search).has('launcher')
	|| sessionStorage.getItem(FORCE_LAUNCHER_KEY) === '1';
sessionStorage.removeItem(FORCE_LAUNCHER_KEY);
if (new URLSearchParams(location.search).has('launcher')) {
	// クエリが残ると以後のリロードが常にランチャになるので消す
	history.replaceState(null, '', location.pathname);
}

// アプリ内でサインアウトされていたら（account が消えている）、台帳からの自動復活はせず
// ランチャに戻す。トークン失効 → frontend の自動サインアウトのループもここで止まる
const expectedAccountId = localStorage.getItem(EXPECT_ACCOUNT_KEY);
const signedOutInApp = expectedAccountId != null && localStorage.getItem('account') == null;
// 前回ブートしたアカウントの最新の状態（未読の数・名前など）を台帳に書き戻す。トークンは台帳の値を残す
// （account-snapshot.js。台帳に無いアカウントは足さない）
if (!signedOutInApp && expectedAccountId != null) {
	const bootedEntry = loadAccounts().find((a) => a.id === expectedAccountId);
	const latest = accountForLedger(bootedEntry, localStorage.getItem('account'), expectedAccountId);
	if (latest != null) upsertAccount({ ...bootedEntry, account: latest });
}
if (signedOutInApp) {
	localStorage.removeItem(ACTIVE_KEY);
	localStorage.removeItem(EXPECT_ACCOUNT_KEY);
}

// ---- 共有の受け取り ----------------------------------------------------------
// missririca://share?text=&url=&title=&account= を、スキーマ起動（iOS/Android）と
// Android 共有シート（MainActivity が同スキーマに変換）から受け、選んだアカウントの
// frontend を `/share?...`（本家の share ページ）で boot して投稿フォームに着地させる

const PENDING_SHARE_KEY = 'ririca:pendingShare';
// stashShare が共有を置いた回数（routeShare が実行中に届いた共有に気づくため）
let shareGeneration = 0;
// 投稿ダイアログで開く共有（routeShare が置き、frontend が __ririca.takePendingShare() で受け取る）
const SHARE_DIALOG_KEY = 'ririca:shareDialog';
// frontend が受け取るまで待つ時間（画面が描かれてから）。過ぎたら受け取る口の無い variant とみなす
const SHARE_DIALOG_WAIT_MS = 6000;
const LAUNCH_SHARE_HANDLED_KEY = 'ririca:launchShareHandled';

function parseShareUrl(urlStr) {
	if (typeof urlStr !== 'string' || urlStr === '') return null;
	let u;
	try {
		u = new URL(urlStr);
	} catch {
		return null;
	}
	if (u.protocol !== 'missririca:') return null;
	const route = u.host !== '' ? u.host : u.pathname.replace(/^\/+/, '');
	if (route !== 'share') return null;
	const share = {};
	for (const key of ['text', 'url', 'title', 'account']) {
		const value = u.searchParams.get(key);
		if (value != null && value !== '') share[key] = value;
	}
	if (share.text == null && share.url == null && share.title == null) return null;
	return share;
}

// Share Extension（iOS）/ ネイティブ側（Android）が置いた共有ペイロードを取り込む。
// 画像は base64 で受け、このページ内に限り保持する（sessionStorage のクォータに
// 乗せない。/share への遷移前にアップロードして fileIds に変換するため、
// ページを跨いで持ち越す必要がない）
let pendingNativeImages = null;

async function collectNativeShare() {
	try {
		const plugin = window.Capacitor?.Plugins?.RiricaShare;
		if (plugin?.consumePendingShare == null) return null;
		const { share } = await plugin.consumePendingShare();
		if (share == null || typeof share !== 'object') return null;
		return share;
	} catch {
		return null;
	}
}

// スキーマ URL とネイティブ経由ペイロードを pendingShare に合流させる
function stashShare(urlShare, nativeShare) {
	if (urlShare == null && nativeShare == null) return false;
	const share = { ...(urlShare ?? {}) };
	if (nativeShare != null) {
		// account は iOS 共有シート内で選ばれた送り先（台帳 entry の id）
		for (const key of ['text', 'url', 'title', 'account']) {
			if (typeof nativeShare[key] === 'string' && nativeShare[key] !== '') share[key] = nativeShare[key];
		}
		if (Array.isArray(nativeShare.images) && nativeShare.images.length > 0) {
			pendingNativeImages = nativeShare.images;
		}
	}
	if (share.text == null && share.url == null && share.title == null && pendingNativeImages == null) return false;
	sessionStorage.setItem(PENDING_SHARE_KEY, JSON.stringify(share));
	shareGeneration += 1;
	return true;
}

// コールドスタートの起動 URL・起動中の appUrlOpen・Share Extension の置き土産を拾う
async function setupNativeShare() {
	try {
		const cap = window.Capacitor;
		if (cap?.getPlatform == null || cap.getPlatform() === 'web') return;
		const appPlugin = cap.Plugins?.App ?? cap.registerPlugin?.('App');
		if (appPlugin == null) return;
		appPlugin.addListener('appUrlOpen', async ({ url }) => {
			// この URL は getLaunchUrl からも見えることがあるため、処理済みとして記録する
			// （/share へ遷移したあとのリロードで選択をやり直させない）
			sessionStorage.setItem(LAUNCH_SHARE_HANDLED_KEY, url);
			// 通知のタップ（Android は MainActivity が missririca://notification に変換して届ける）
			const tap = parseNotificationUrl(url);
			if (tap != null) {
				routeNotificationTap(tap.data, tap.tapId);
				return;
			}
			if (stashShare(parseShareUrl(url), await collectNativeShare())) routeShare();
		});
		// フォアグラウンド復帰時も App Group を確認する（拡張からの起動が
		// 効かなかった環境で、手動でアプリに戻ったときの受け皿）
		appPlugin.addListener('resume', async () => {
			if (stashShare(null, await collectNativeShare())) routeShare();
		});
		const [launch, nativeShare] = await Promise.all([
			appPlugin.getLaunchUrl?.() ?? Promise.resolve(null),
			collectNativeShare(),
		]);
		const launchUrl = launch?.url ?? '';
		// getLaunchUrl は同じセッション中ずっと同じ URL を返すので、一度扱った
		// 起動 URL はリロードを跨いで無視する（/share 遷移後の再発火を防ぐ）
		const freshLaunchUrl = launchUrl !== '' && sessionStorage.getItem(LAUNCH_SHARE_HANDLED_KEY) !== launchUrl;
		if (freshLaunchUrl) sessionStorage.setItem(LAUNCH_SHARE_HANDLED_KEY, launchUrl);
		// 通知のタップで起動した（Android のコールドスタート）
		const launchTap = freshLaunchUrl ? parseNotificationUrl(launchUrl) : null;
		if (launchTap != null) {
			// 先に消費済みの共有ペイロードがあれば失わないよう退避してから通知遷移する
			stashShare(null, nativeShare);
			routeNotificationTap(launchTap.data, launchTap.tapId);
			return;
		}
		const urlShare = freshLaunchUrl ? parseShareUrl(launchUrl) : null;
		stashShare(urlShare, nativeShare);
	} catch { /* 共有が拾えなくても通常起動は続ける */ }
}

// 共有ファイル（画像・動画）を選択アカウントのドライブへアップロードして fileId を返す。
// ネイティブ（RiricaShare.uploadShareFile）がファイルから直接送る。WebView に中身を通さないので
// アプリ側の大きさの上限は無く、効くのはサーバー側の上限だけ（超えたらサーバーのエラーを伝える）
async function uploadShareImage(entry, image) {
	const plugin = window.Capacitor?.Plugins?.RiricaShare;
	if (plugin?.uploadShareFile != null && image.data == null) {
		const res = await plugin.uploadShareFile({ name: image.name, instanceUrl: entry.instanceUrl, token: entry.account.token });
		if (typeof res?.id !== 'string') throw new Error('アップロード応答が不正です');
		return res.id;
	}
	// 旧形式（base64 で中身を受け取った場合）の互換
	const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
	const blob = new Blob([bytes], { type: image.type || 'application/octet-stream' });
	const form = new FormData();
	form.set('i', entry.account.token);
	form.set('file', blob, image.name || 'share-image');
	const res = await fetch(`${entry.instanceUrl}/api/drive/files/create`, {
		method: 'POST',
		body: form,
		signal: AbortSignal.timeout(60_000),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const json = await res.json().catch(() => null);
	if (typeof json?.id !== 'string') throw new Error('アップロード応答が不正です');
	return json.id;
}

// ---- 共有動画の圧縮（アップロード前。2026-12-03 オーナー要望） ----
// Cloudflare の無料プランは 1 回の送信が 100MB まで（超えると送信途中で接続が切られる）。
// 余裕を持たせた 95MB を超える動画は、画質ごとの予想サイズを見せて圧縮するか選んでもらう
const SHARE_UPLOAD_LIMIT_BYTES = 95 * 1024 * 1024;

const formatMb = (bytes) => `${Math.max(1, Math.round(bytes / 1024 / 1024))}MB`;

/** 圧縮中の進み具合を画面の下に出す（トーストは更新できないので専用の表示） */
function showCompressProgress() {
	const el = document.createElement('div');
	el.setAttribute('style', 'position:fixed;left:16px;right:16px;top:calc(env(safe-area-inset-top) + 12px);z-index:2147483646;padding:12px 14px;border-radius:12px;background:#1f2d23;color:#e4ebe2;font:14px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)');
	el.textContent = '動画を圧縮しています…';
	document.body.appendChild(el);
	return {
		update(fraction) { el.textContent = `動画を圧縮しています… ${Math.round(fraction * 100)}%`; },
		remove() { el.remove(); },
	};
}

/**
 * 上限を超える動画なら、画質ごとの予想サイズを ActionSheet で見せて圧縮するか選んでもらう。
 * 戻り値: 送るファイル（圧縮したら置き換わる）、または null（この動画は添付しない）
 */
async function maybeCompressShareVideo(image) {
	const plugin = window.Capacitor?.Plugins?.RiricaShare;
	const sheet = window.Capacitor?.Plugins?.ActionSheet;
	if (!String(image.type ?? '').startsWith('video/') || typeof image.size !== 'number'
		|| image.size <= SHARE_UPLOAD_LIMIT_BYTES || plugin?.estimateVideoCompression == null || sheet?.showActions == null) {
		return image;
	}
	let estimate = null;
	try {
		estimate = await plugin.estimateVideoCompression({ name: image.name });
	} catch { /* 見積もれなければ、そのまま送るか選んでもらうだけにする */ }
	// 元より小さくなるものだけを候補にする
	const options = (estimate?.options ?? []).filter((o) => typeof o.bytes === 'number' && o.bytes < image.size);
	const actions = [
		...options.map((o) => ({ title: `${o.label} で圧縮（約 ${formatMb(o.bytes)}${o.bytes > SHARE_UPLOAD_LIMIT_BYTES ? '・まだ上限超え' : ''}）` })),
		{ title: `そのまま送る（${formatMb(image.size)}・失敗するかも）` },
		{ title: 'この動画は添付しない', style: 'DESTRUCTIVE' },
	];
	const { index } = await sheet.showActions({
		title: `動画が約 ${formatMb(image.size)} あります`,
		message: `サーバーの上限（目安 ${formatMb(SHARE_UPLOAD_LIMIT_BYTES)}）を超えると送れません。画質を落として圧縮できます`,
		options: actions,
	});
	if (index < 0 || index === actions.length - 1) return null;
	if (index === options.length) return image;
	const chosen = options[index];
	const progress = showCompressProgress();
	const listener = await plugin.addListener?.('compressProgress', (e) => progress.update(e?.progress ?? 0));
	try {
		const result = await plugin.compressVideo({ name: image.name, preset: chosen.id });
		showSystemToast(`動画を ${chosen.label} に圧縮しました（${formatMb(image.size)} → ${formatMb(result.size)}）`);
		return { ...image, name: result.name, size: result.size, type: result.type };
	} finally {
		progress.remove();
		listener?.remove?.();
	}
}

// 共有先アカウントを選ぶ。ネイティブは ActionSheet、プラグインが無い開発プレビューは
// window.prompt の番号選択にフォールバックする
async function pickShareAccount(accounts) {
	const labels = accounts.map((a) => {
		const host = displayHost(a.instanceUrl);
		return a.name ? `${a.name}（@${a.username}）— ${host}` : `@${a.username} — ${host}`;
	});
	const sheet = window.Capacitor?.Plugins?.ActionSheet;
	if (sheet?.showActions != null) {
		const { index } = await sheet.showActions({
			title: '共有先のアカウント',
			options: [...labels.map((title) => ({ title })), { title: 'キャンセル', style: 'CANCEL' }],
		});
		return index >= 0 && index < accounts.length ? accounts[index] : null;
	}
	const answer = window.prompt(`共有先のアカウント番号を入力:\n${labels.map((l, i) => `${i + 1}. ${l}`).join('\n')}`, '1');
	const n = Number(answer);
	return Number.isInteger(n) && n >= 1 && n <= accounts.length ? accounts[n - 1] : null;
}

// pendingShare があれば共有先を決めて /share へ遷移する。遷移を始めたら true。
// 同時に 1 本だけ走らせる（2026-12-16、MISSRIRICA-4E）。Android で共有からアプリに戻ると appUrlOpen と resume の両方が
// routeShare を呼び、アカウントを選ぶアクションシートを二重に開いて「Fragment already added」で落ちていた
// 実行中に別の共有が届いた（stashShare が書き直した）ら、終わったあとにもう一度だけ扱う（最大 3 回。届いた共有を取りこぼさない）
const routeShare = singleFlight(async () => {
	for (let i = 0; i < 3; i += 1) {
		const generation = shareGeneration;
		const routed = await routeShareNow();
		if (routed || generation === shareGeneration) return routed;
	}
	return false;
});

/** 読んだ共有（raw）がまだ残っているときだけ消す（実行中に届いた新しい共有を消さない） */
function clearPendingShare(raw) {
	if (sessionStorage.getItem(PENDING_SHARE_KEY) === raw) sessionStorage.removeItem(PENDING_SHARE_KEY);
}

async function routeShareNow() {
	const raw = sessionStorage.getItem(PENDING_SHARE_KEY);
	if (raw == null) return false;
	// 投稿画面などで入力欄にフォーカスがあるとキーボードが出たままになり、画面下の進み具合や
	// トーストがその裏に隠れる（2026-12-03 実機）。共有の処理を始める前にキーボードを閉じる
	document.activeElement?.blur?.();
	let share;
	try {
		share = JSON.parse(raw);
	} catch {
		clearPendingShare(raw);
		return false;
	}
	const accounts = loadAccounts();
	if (accounts.length === 0) {
		// pendingShare（テキスト分）は残したままにする: ログイン後の起動で投稿画面に着地する。
		// 画像はページを跨いで保持できないためここで手放す
		showSystemToast(pendingNativeImages != null
			? '共有を受け取りました。ログイン後に投稿画面が開きます（画像はもう一度共有してください）'
			: '共有を受け取りました。ログインすると投稿画面が開きます');
		pendingNativeImages = null;
		// 画像しかない共有はテキスト分が空なので持ち越さない
		if (share.text == null && share.url == null && share.title == null) {
			clearPendingShare(raw);
		}
		return false;
	}
	let target = share.account != null ? accounts.find((a) => a.id === share.account) : null;
	if (target == null && accounts.length === 1) target = accounts[0];
	if (target == null) {
		try {
			target = await pickShareAccount(accounts);
		} catch {
			target = null; // シートの表示失敗はキャンセル扱い
		}
	}
	if (target == null) {
		// キャンセル: 共有を破棄して通常起動に戻る
		clearPendingShare(raw);
		return false;
	}
	clearPendingShare(raw);
	const query = new URLSearchParams();
	for (const key of ['text', 'url', 'title']) {
		if (share[key] != null) query.set(key, share[key]);
	}

	// 画像は遷移前に（このページで）選択アカウントのドライブへ上げ、fileIds で渡す
	const images = pendingNativeImages;
	pendingNativeImages = null;
	if (images != null && images.length > 0) {
		let current = null;
		try {
			const fileIds = [];
			for (const original of images) {
				// 上限を超える動画は、送る前に圧縮するか選んでもらう（null = この動画は添付しない）
				const image = await maybeCompressShareVideo(original);
				if (image == null) continue;
				current = image;
				showSystemToast(`添付ファイルをアップロードしています…（${images.indexOf(original) + 1}/${images.length}）`, { record: false });
				fileIds.push(await uploadShareImage(target, image));
			}
			if (fileIds.length > 0) query.set('fileIds', fileIds.join(','));
		} catch (error) {
			// 大きなファイルは、サーバーの手前（Cloudflare の無料プランは 1 回 100MB まで、nginx の
			// client_max_body_size など）が送信の途中で接続を切ることがあり、iOS では 413 ではなく
			// 「ネットワーク接続が切れました」になる（2026-12-03 実機、4 分 47 秒の動画）。通信の不調と
			// 誤解しないよう、大きさとサーバー側の上限の可能性を書き添える
			const sizeMb = typeof current?.size === 'number' ? Math.round(current.size / 1024 / 1024) : null;
			const hint = sizeMb != null && sizeMb >= 50
				? ` ファイルが約 ${sizeMb}MB あり、サーバー側の上限で切られた可能性があります。`
				: '';
			showSystemToast(`添付ファイルのアップロードに失敗しました（${String(error?.message ?? error)}）。${hint}テキストのみで続行します`);
			// すぐ投稿画面へ移るとトーストが画面の移動で消え、失敗に気づけない（2026-12-03 実機）。読める間だけ待つ
			await new Promise((resolve) => window.setTimeout(resolve, 4000));
		}
	}

	localStorage.setItem(ACTIVE_KEY, target.id);
	sessionStorage.removeItem(VISITOR_KEY);
	// 独立した /share ページではなく、タイムラインの上の投稿ダイアログで開く（2026-12-05 オーナー要望）。
	// 受け取る口（fork の utility/standalone-share.ts）の無い variant では fallBackToSharePage が /share へ移す
	sessionStorage.setItem(SHARE_DIALOG_KEY, query.toString());
	location.href = '/';
	return true;
}

// 投稿ダイアログで開くはずの共有が、画面が描かれてからしばらくたっても受け取られなければ、従来の /share ページへ移す
function fallBackToSharePage() {
	if (sessionStorage.getItem(SHARE_DIALOG_KEY) == null) return;
	const startedAt = Date.now();
	let mountedAt = null;
	const timer = window.setInterval(() => {
		const query = sessionStorage.getItem(SHARE_DIALOG_KEY);
		if (query == null) {
			window.clearInterval(timer);
			return;
		}
		const mounted = isAppMounted();
		// 描かれないまま 30 秒たったら諦める（起動の失敗は救済画面が扱う）。共有は捨てずに /share へ
		if (!mounted && Date.now() - startedAt < 30_000) return;
		if (mounted && mountedAt == null) mountedAt = Date.now();
		if (mounted && Date.now() - mountedAt < SHARE_DIALOG_WAIT_MS) return;
		window.clearInterval(timer);
		sessionStorage.removeItem(SHARE_DIALOG_KEY);
		location.href = `/share?${query}`;
	}, 500);
}

// ---- 通知のタップ ------------------------------------------------------------
// 通知を開いたら、その通知を受け取ったアカウントに切り替えて、PWA（Misskey 本家の
// Service Worker の notificationclick）と同じ画面を開く。開く先の規則は relay/src/open.ts。
// - iOS: @capacitor-firebase/messaging の notificationActionPerformed（userInfo に relay の data）。
//   コールドスタートのタップは AppDelegate の LaunchNotificationBuffer が預かってプラグインへ渡し、
//   プラグインが JS のリスナーが付くまで保持する。届くのはブートの開始後になることがあり、
//   そのときは bootApp を中断して開き直す（bootApp の catch が notificationRouting を見る）
// - Android: MainActivity が missririca://notification?... に変換し、appUrlOpen / launchUrl で届く
// data のキー: ririca_sub（購読 id）、ririca_account（台帳 id の形）、ririca_open（開く先）、
// payload（Misskey の push ペイロード。大きいものは relay が要約にしている）

const NOTIFICATION_TAP_HANDLED_KEY = 'ririca:notificationTapHandled';
const NOTIFICATIONS_PATH = '/my/notifications';

// 開く先として受け付けるパス（relay の open.ts が作る形だけ）。missririca://notification は
// 外部からも開けるので、ここに無い形（設定画面など）へは連れて行かない
const SAFE_OPEN_PATHS = [
	/^\/notes\/[A-Za-z0-9_-]{1,64}$/,
	/^\/@[A-Za-z0-9_]{1,128}(@[^\s/?#@\\]{1,253})?$/,
	/^\/my\/(follow-requests|notifications)$/,
	/^\/timeline\/antenna\/[A-Za-z0-9_-]{1,64}$/,
	/^\/chat\/(room|user)\/[A-Za-z0-9_-]{1,64}$/,
];
const isSafeOpenPath = (path) => typeof path === 'string' && SAFE_OPEN_PATHS.some((re) => re.test(path));

function parsePushPayload(data) {
	if (typeof data?.payload !== 'string') return null;
	try {
		return JSON.parse(data.payload);
	} catch {
		return null;
	}
}

// 開く先。relay が付けた ririca_open を優先し、無ければ（この値を持たない旧 relay からの通知）
// payload から relay/src/open.ts と同じ規則で決める。決められなければ通知一覧
function notificationOpenPath(data) {
	if (isSafeOpenPath(data?.ririca_open)) return data.ririca_open;
	const p = parsePushPayload(data);
	const body = p?.body;
	let path = null;
	if (body != null && typeof body === 'object') {
		if (p.type === 'notification') {
			if (body.type === 'receiveFollowRequest') path = '/my/follow-requests';
			else if (body.note != null) path = `/notes/${body.note.id}`;
			else if (body.user != null) path = body.user.host == null ? `/@${body.user.username}` : `/@${body.user.username}@${body.user.host}`;
		} else if (p.type === 'unreadAntennaNote') {
			path = `/timeline/antenna/${body.antenna?.id}`;
		} else if (p.type === 'newChatMessage') {
			path = body.toRoomId != null ? `/chat/room/${body.toRoomId}` : `/chat/user/${body.fromUserId}`;
		}
	}
	return isSafeOpenPath(path) ? path : NOTIFICATIONS_PATH;
}

// 通知を受け取ったアカウント: 購読 id → 台帳 id の形 → 受け取ったユーザーの id（台帳で 1 件に決まるときだけ）
function findNotificationAccount(data, accounts) {
	if (typeof data?.ririca_sub === 'string') {
		const hit = accounts.find((a) => a.push?.id === data.ririca_sub);
		if (hit != null) return hit;
	}
	if (typeof data?.ririca_account === 'string') {
		const hit = accounts.find((a) => a.id === data.ririca_account);
		if (hit != null) return hit;
	}
	const userId = parsePushPayload(data)?.userId;
	if (typeof userId === 'string') {
		const hits = accounts.filter((a) => a.account?.id === userId);
		if (hits.length === 1) return hits[0];
	}
	return null;
}

// missririca://notification?id=&ririca_sub=&ririca_account=&ririca_open=&payload=（Android の MainActivity が作る）
function parseNotificationUrl(urlStr) {
	if (typeof urlStr !== 'string' || urlStr === '') return null;
	let u;
	try {
		u = new URL(urlStr);
	} catch {
		return null;
	}
	if (u.protocol !== 'missririca:') return null;
	const route = u.host !== '' ? u.host : u.pathname.replace(/^\/+/, '');
	if (route !== 'notification') return null;
	const data = {};
	for (const key of ['ririca_sub', 'ririca_account', 'ririca_open', 'payload']) {
		const value = u.searchParams.get(key);
		if (value != null && value !== '') data[key] = value;
	}
	return { data, tapId: u.searchParams.get('id') ?? urlStr };
}

// 遷移を始めたら true（このページでの通常起動はしない）
let notificationRouting = false;

/**
 * 通知のタップを処理する。受け取ったアカウントをアクティブにして開く先へ遷移する
 * （切替はリロード方式なので、同じアカウントでも開き直す）。アカウントが台帳に無い
 * （削除済み・別端末の購読など）ときは今の画面のまま知らせるだけにする
 */
function routeNotificationTap(data, tapId) {
	if (data == null || typeof data !== 'object') return false;
	// 同じタップを二度扱わない（遷移後のリロードで launchUrl や保持されたイベントが再び届くことがある）
	if (typeof tapId === 'string' && tapId !== '') {
		if (sessionStorage.getItem(NOTIFICATION_TAP_HANDLED_KEY) === tapId) return false;
		sessionStorage.setItem(NOTIFICATION_TAP_HANDLED_KEY, tapId);
	}
	const target = findNotificationAccount(data, loadAccounts());
	if (target == null) {
		// relay の data が無い通知（中身を判別できない）は、アプリが開くだけにしておく
		if (data.ririca_sub != null || data.ririca_account != null || data.payload != null) {
			showSystemToast('この通知を受け取ったアカウントが見つかりませんでした（Riricaメニューから削除したアカウントかもしれません）');
		}
		return false;
	}
	document.activeElement?.blur?.();
	localStorage.setItem(ACTIVE_KEY, target.id);
	sessionStorage.removeItem(VISITOR_KEY);
	notificationRouting = true;
	location.href = notificationOpenPath(data);
	return true;
}

async function setupNotificationTap() {
	try {
		const cap = window.Capacitor;
		if (cap?.getPlatform == null || cap.getPlatform() === 'web') return;
		const messaging = cap.Plugins?.FirebaseMessaging;
		if (messaging?.addListener == null) return;
		await messaging.addListener('notificationActionPerformed', (event) => {
			if (event?.actionId === 'dismiss') return;
			const data = event?.notification?.data;
			routeNotificationTap(data, data?.['gcm.message_id'] ?? event?.notification?.id);
		});
	} catch { /* タップを拾えなくても通常起動は続ける */ }
}

function startShell() {
	const activeEntry = loadAccounts().find((a) => a.id === localStorage.getItem(ACTIVE_KEY));
	const visitorInstance = sessionStorage.getItem(VISITOR_KEY);

	if (forceLauncher || signedOutInApp) {
		showLauncher();
		// 通知設定への直行導線（__ririca.openNotificationSettings）: 通知タブで使用中
		// アカウントの設定を開いて見える位置へスクロールする
		if (sessionStorage.getItem(OPEN_NOTIFY_KEY) === '1') {
			sessionStorage.removeItem(OPEN_NOTIFY_KEY);
			openNotifySettingsFor(localStorage.getItem(ACTIVE_KEY));
		}
		// アカウントメニューの「アカウントを追加」からの導線: ログインのタブのサーバーの入力欄を見せる
		if (sessionStorage.getItem(LAUNCHER_VIEW_KEY) === 'signin') {
			sessionStorage.removeItem(LAUNCHER_VIEW_KEY);
			selectTab('connect');
			showConnectView('signin');
		}
	} else if (activeEntry != null) {
		if (activeEntry.frontendVariant == null) {
			// frontendVariant 未設定の旧台帳エントリは、初回ブート時に
			// 接続先の版から自動判定して保存する（失敗したら既定 variant で起動し次回再試行）
			(async () => {
				let bootVariant = null;
				try {
					const assets = await assetsPromise;
					const recommended = await detectVariant(activeEntry.instanceUrl, assets);
					if (recommended?.save != null) {
						activeEntry.frontendVariant = recommended.save;
						upsertAccount(activeEntry);
					}
					// 保存しないとき（規則が指したフォークを catalog を得ずに判定した）は、近い本家の版で開き、次の起動で判定し直す
					bootVariant = activeEntry.frontendVariant ?? recommended?.variant;
				} catch { /* 判定失敗時は既定で起動する */ }
				bootApp(activeEntry.instanceUrl, activeEntry.account, bootVariant ?? activeEntry.frontendVariant);
			})();
		} else {
			bootApp(activeEntry.instanceUrl, activeEntry.account, activeEntry.frontendVariant);
		}
	} else if (visitorInstance != null) {
		// visitor も接続先の版から判定する（失敗時は既定）
		(async () => {
			let variant = null;
			try {
				const assets = await assetsPromise;
				variant = (await detectVariant(visitorInstance, assets))?.variant ?? null;
			} catch { /* 既定で起動 */ }
			bootApp(visitorInstance, null, variant ?? undefined);
		})();
	} else {
		showLauncher();
	}
}

(async () => {
	// 共有シートの送り先一覧を最新の台帳に合わせる（この機能より前に保存された台帳も拾う）
	mirrorAccountsForShareSheet(loadAccounts());
	// Android の戻る: Misskey の中では戻り、戻りきったら標準どおりアプリを離れる（back-button.js）
	setupAndroidBackButton({ launcherEl });
	// Android の WebView はクリップボードを読めないので、readText をネイティブ経由にする（clipboard.js）
	setupAndroidClipboardRead();
	// 共有の起動 URL・App Group と、通知タップのリスナー登録を並列に行う
	await Promise.all([
		setupNativeShare(),
		setupNotificationTap(),
	]);
	// 保持されていたタップのイベントがすぐ届いたときは、ここで拾って二度起動しない（間に合わなければ
	// ブートの途中で開き直す）
	await new Promise((resolve) => window.setTimeout(resolve, 0));
	// 通知の開く先への遷移を始めたら、このページでの通常起動はしない
	if (notificationRouting) return;
	// 共有の着地（/share への遷移）を始めたら、このページでの通常起動はしない
	if (await routeShare()) return;
	startShell();
})();
