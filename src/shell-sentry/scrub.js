// Sentry に送る前に、URL のクエリ・トークンなど利用者に結び付く値を伏せる。
// entry.js の beforeSend / beforeBreadcrumb から使う。Sentry の SDK に依存しない部分だけを置き、
// node --test で確かめる（test/shell/sentry-scrub.test.mjs）

import { shapeRequestUrl } from './request-path.js';
import { routeShape } from './screen-route.js';

// トークン類（Misskey の i、Authorization など）を伏せる対象のキー名
const SECRET_KEY_RE = /^(i|token|authorization|password|secret|deletetoken|x-delete-token|fcmtoken|auth|p256dh)$/i;

// スキームから始まる URL（https:、capacitor:、app: など）
const ABSOLUTE_URL_RE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * URL はホスト名とパスだけ残す（クエリとハッシュにトークンや閲覧先の URL が載ることがある）。
 * 相対 URL（例 `/url?url=https%3A%2F%2F…`、`?q=…`）は ? と # から後ろを落とし、パスだけ残す
 * （2026-12-05。以前は new URL が失敗した値をそのまま返していて、相対 URL のクエリが送られていた）
 */
export function scrubUrl(value) {
	if (typeof value !== 'string') return value;
	if (!value.includes('?') && !value.includes('#') && !value.includes('@')) return value;
	if (ABSOLUTE_URL_RE.test(value)) {
		try {
			const u = new URL(value);
			return `${u.protocol}//${u.host}${u.pathname}`;
		} catch {
			// 解釈できない値も、? と # から後ろは落とす
		}
	}
	return value.replace(/[?#][\s\S]*$/, '');
}

/** オブジェクトの中のトークンらしき値を伏せる（深さ 5 まで・循環参照ガード付き） */
export function scrubObject(value, depth = 0, seen = new WeakSet()) {
	if (value == null || typeof value !== 'object' || depth > 5) return value;
	if (seen.has(value)) return value;
	seen.add(value);
	for (const key of Object.keys(value)) {
		if (SECRET_KEY_RE.test(key)) {
			value[key] = '[伏せ字]';
		} else if (typeof value[key] === 'string' && /^https?:\/\//.test(value[key])) {
			value[key] = scrubUrl(value[key]);
		} else {
			scrubObject(value[key], depth + 1, seen);
		}
	}
	return value;
}

/**
 * パンくずを送れる形にする。送らないものは null。
 * 画面のテキスト（ノート本文など）を拾う console・UI クリックのメッセージは捨て、
 * 通信と画面遷移の記録だけ残す（URL はクエリを落とす）。
 * ネイティブの通信のパンくず（category http）は data の http.query・http.fragment にクエリを別に持つので消す。
 * 2026-12-20（Plan 0015 項目 4）から、通信の URL のパスにあるユーザー名・id を伏せ（request-path.js。/api/… の名前は残す）、
 * 画面遷移（from・to）はタグ screen と同じルートの形にする（screen-route.js。/@alice → /@:user）。
 * どのユーザー・どの投稿を見ていたかを送らないため
 */
export function scrubBreadcrumb(breadcrumb) {
	if (breadcrumb == null || typeof breadcrumb !== 'object') return breadcrumb;
	if (breadcrumb.category === 'console') return null;
	if (breadcrumb.category?.startsWith('ui.')) {
		breadcrumb.message = undefined;
	}
	const data = breadcrumb.data;
	if (data != null && typeof data === 'object') {
		if ('url' in data) data.url = shapeRequestUrl(scrubUrl(data.url));
		for (const key of ['from', 'to']) {
			if (typeof data[key] === 'string') data[key] = shapeNavigation(data[key]);
			else if (key in data) data[key] = scrubUrl(data[key]);
		}
		delete data['http.query'];
		delete data['http.fragment'];
	}
	return breadcrumb;
}

/** 画面遷移の from・to（パスか URL）を、ルートの形にする。URL ならスキームとホストは残す */
function shapeNavigation(value) {
	const scrubbed = scrubUrl(value);
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(scrubbed)) {
		try {
			const u = new URL(scrubbed);
			return `${u.protocol}//${u.host}${routeShape(u.pathname)}`;
		} catch {
			return scrubbed;
		}
	}
	return scrubbed.startsWith('/') ? routeShape(scrubbed) : scrubbed;
}

/** イベントの request から、Cookie・ヘッダ・本文・クエリを落とし、URL はホストとパスだけにする */
export function scrubRequest(request) {
	if (request == null || typeof request !== 'object') return request;
	delete request.cookies;
	delete request.headers;
	delete request.data;
	delete request.query_string;
	delete request.fragment;
	if ('url' in request) request.url = scrubUrl(request.url);
	return request;
}

/**
 * イベント全体のパンくずを伏せる。
 * beforeBreadcrumb を通るのは JS で足したパンくずだけで、@sentry/capacitor の DeviceContext の
 * integration がイベントに混ぜるネイティブのパンくず（iOS・Android の通信など）は通らないため、送る前にもう一度かける
 */
export function scrubEventBreadcrumbs(event) {
	if (!Array.isArray(event?.breadcrumbs)) return event;
	event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter((b) => b != null);
	return event;
}
