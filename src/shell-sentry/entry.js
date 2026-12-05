// Sentry の SDK（Plan 0013）。シェルはバンドラを使わないので、build-shell が
// このファイルだけを esbuild で www/sentry.js（ES モジュール）にまとめる。
// launcher.js は「エラー報告を送る」がオンのときだけ動的 import する（オフなら読み込みもしない）。
import * as Sentry from '@sentry/capacitor';
import * as SentryBrowser from '@sentry/browser';
import { createSeenSet, isMisskeyApiError, rewriteMisskeyApiErrorEvent } from './misskey-api-error.js';
import { isAiScriptError, isDevEvent } from './noise-filter.js';

function readDevReportsOptIn() {
	try {
		return globalThis.localStorage?.getItem('ririca:sentryDevReports') === 'on';
	} catch {
		return false;
	}
}

const DSN = 'https://998c86c828305928a4bf76d6be403fa7@o4507818342219776.ingest.us.sentry.io/4512532259274752';

// トークン類（Misskey の i、Authorization など）を伏せる対象のキー名
const SECRET_KEY_RE = /^(i|token|authorization|password|secret|deletetoken|x-delete-token|fcmtoken|auth|p256dh)$/i;

/** URL はホスト名とパスだけ残す（クエリとハッシュにトークンが載ることがある） */
function scrubUrl(value) {
	if (typeof value !== 'string') return value;
	try {
		const u = new URL(value);
		return `${u.protocol}//${u.host}${u.pathname}`;
	} catch {
		return value;
	}
}

/** オブジェクトの中のトークンらしき値を伏せる（深さ 5 まで） */
function scrubObject(value, depth = 0) {
	if (value == null || typeof value !== 'object' || depth > 5) return value;
	for (const key of Object.keys(value)) {
		if (SECRET_KEY_RE.test(key)) {
			value[key] = '[伏せ字]';
		} else if (typeof value[key] === 'string' && /^https?:\/\//.test(value[key])) {
			value[key] = scrubUrl(value[key]);
		} else {
			scrubObject(value[key], depth + 1);
		}
	}
	return value;
}

// Misskey の API のエラーで送った reason（listener と SDK の既定の handler の両方が拾っても 1 回だけ送る）
const sentApiErrors = createSeenSet();

function beforeSend(event, hint) {
	// Misskey の API のエラー（{ code, id, kind, message }）は読める形に直し、code ごとに 1 issue にまとめる
	const reason = hint?.originalException;
	// MissRirica では直せない報告は送らない（判定と落とす理由は noise-filter.js）
	if (isAiScriptError(reason)) return null;
	if (isDevEvent(event, { optIn: readDevReportsOptIn() })) return null;
	if (isMisskeyApiError(reason)) {
		if (!sentApiErrors.first(reason)) return null;
		rewriteMisskeyApiErrorEvent(event, reason);
	}
	// 利用者を特定できる情報は送らない。ip_address を明示的に null にすると、
	// Sentry 側が通信元の IP から利用者の IP・地域を補わなくなる
	event.user = { ip_address: null };
	if (event.request != null) {
		delete event.request.cookies;
		delete event.request.headers;
		delete event.request.data;
		event.request.url = scrubUrl(event.request.url);
	}
	scrubObject(event.extra);
	scrubObject(event.contexts);
	return event;
}

function beforeBreadcrumb(breadcrumb) {
	// 画面のテキスト（ノート本文など）を拾う console・UI クリックのメッセージは捨て、
	// 通信と画面遷移の記録だけ残す（URL はクエリを落とす）
	if (breadcrumb.category === 'console') return null;
	if (breadcrumb.category?.startsWith('ui.')) {
		breadcrumb.message = undefined;
	}
	if (breadcrumb.data != null) {
		breadcrumb.data.url = scrubUrl(breadcrumb.data.url);
		breadcrumb.data.from = scrubUrl(breadcrumb.data.from);
		breadcrumb.data.to = scrubUrl(breadcrumb.data.to);
	}
	return breadcrumb;
}

/**
 * スタックのファイル名を OS によらず app:///<パス> にそろえる（Plan 0013 項目 4 / Plan 0015 項目 1）。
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
		frame.filename = `app://${path}`;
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
	window.addEventListener('error', (event) => {
		if (window.onerror?.__SENTRY_INSTRUMENTED__ === true || event.error == null) return;
		Sentry.captureException(event.error, { mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false } });
	});
	window.addEventListener('unhandledrejection', (event) => {
		if (window.onunhandledrejection?.__SENTRY_INSTRUMENTED__ === true) return;
		Sentry.captureException(event.reason, { mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } });
	});
}

export function initSentry({ release, environment, feedbackOnly = false }) {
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
	Sentry.init({
		dsn: DSN,
		release,
		environment,
		sendDefaultPii: false,
		beforeSend,
		beforeBreadcrumb,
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

export function captureTestError() {
	Sentry.captureException(new Error('MissRirica: Sentry のテスト送信'));
}

/**
 * サーバーと同梱 frontend のバージョン不一致を警告として送る（Plan 0010 の収集部分の代わり）。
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
 * boot.js が自分で捕まえて画面に出すため、SDK の自動収集には乗らない。variant ごとに 1 issue にまとめる
 */
export function reportBootError({ details, host, variant, variantVersion }) {
	Sentry.withScope((scope) => {
		scope.setLevel('error');
		scope.setFingerprint(['boot-error', variant]);
		scope.setTags({ kind: 'boot-error', server_host: host, variant, variant_version: variantVersion });
		scope.setExtra('details', details);
		Sentry.captureMessage(`frontend の起動に失敗: ${variant}`);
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
	await Sentry.close(2000);
}
