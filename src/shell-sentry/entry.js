// Sentry の SDK（Plan 0013）。シェルはバンドラを使わないので、build-shell が
// このファイルだけを esbuild で www/sentry.js（ES モジュール）にまとめる。
// launcher.js は「エラー報告を送る」がオンのときだけ動的 import する（オフなら読み込みもしない）。
import * as Sentry from '@sentry/capacitor';
import * as SentryBrowser from '@sentry/browser';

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

function beforeSend(event) {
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

export function initSentry({ release, environment }) {
	Sentry.init({
		dsn: DSN,
		release,
		environment,
		sendDefaultPii: false,
		beforeSend,
		beforeBreadcrumb,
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

export async function closeSentry() {
	await Sentry.close(2000);
}
