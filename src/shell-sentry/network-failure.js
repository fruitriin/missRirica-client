// 通信そのものの失敗（`TypeError: Failed to fetch` / `Load failed` / `TimeoutError` など）の報告をまとめる（2026-12-05）。
// 以前は既定のまとめ方（スタックの形）で issue が作られ、同じ「サーバーに届かない」が呼び出し元ごとに別の issue に割れ、
// 題名も「window.fetch(launcher)」のようにシェルの fetch の包みを指していた（MISSRIRICA-15・1Q・28・2Q など）。
// 接続先のホストと variant の組で 1 つの issue にまとめ、level を warning にする。
// ホストを残すのは、misskey.io の CORS（MISSRIRICA-7）や Referer の拒否のように、特定のサーバーだけで続く
// 直せる原因を issue の一覧から見つけられるようにするため。
// 端末の通信の状態（オフライン・裏に回っている・前面に戻った直後）による失敗は送らない（noise-filter.js の shouldDropNetworkFailure）。
//
// Sentry の SDK に依存しない部分だけを置き、node --test で確かめる（test/shell/sentry-network-failure.test.mjs）

import { isNetworkFetchError } from '../shell/boot-network.js';
import { requestPathTag, shapeRequestPath } from './request-path.js';

/** イベントの主な例外（Sentry が題名に使うのは values の最後） */
export function mainException(event) {
	const values = event?.exception?.values;
	return Array.isArray(values) && values.length > 0 ? values[values.length - 1] : null;
}

/**
 * 通信そのものの失敗の報告か。元の例外（hint.originalException）があればそれで判定し、
 * 無ければイベントの例外の型と値で判定する（boot-network.js の isNetworkFetchError と同じ基準）
 */
export function isNetworkFailureEvent(event, reason) {
	if (reason != null && typeof reason === 'object') return isNetworkFetchError(reason);
	const ex = mainException(event);
	if (ex == null) return false;
	return isNetworkFetchError({ name: ex.type, message: ex.value });
}

const HOST_RE = /^[a-z0-9.-]+(?::\d+)?$/i;

/** 例外の文言の末尾の「(misskey.io)」からホストを取る（Chromium・WebKit は失敗した接続先のホストを付ける） */
export function hostFromMessage(message) {
	if (typeof message !== 'string') return null;
	const m = /\(([^()\s]+)\)\s*$/.exec(message);
	if (m == null || !HOST_RE.test(m[1])) return null;
	return m[1].toLowerCase();
}

/**
 * 直前の失敗した通信（応答の無い fetch / xhr の breadcrumb）の接続先のホスト。
 * 相対 URL（シェルの同梱のファイル）は 'shell' にする
 */
export function hostFromBreadcrumbs(breadcrumbs) {
	if (!Array.isArray(breadcrumbs)) return null;
	for (let i = breadcrumbs.length - 1; i >= 0; i--) {
		const b = breadcrumbs[i];
		if (b?.category !== 'fetch' && b?.category !== 'xhr') continue;
		const url = b.data?.url;
		if (typeof url !== 'string' || b.data?.status_code != null) continue;
		if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return 'shell';
		try {
			return new URL(url).host.toLowerCase();
		} catch {
			continue;
		}
	}
	return null;
}

/** 失敗した通信の接続先のホスト（文言 → breadcrumb → 接続先のタグ の順に探す） */
export function networkFailureHost(event) {
	const ex = mainException(event);
	return hostFromMessage(ex?.value)
		?? hostFromBreadcrumbs(event?.breadcrumbs)
		?? (typeof event?.tags?.server_host === 'string' && event.tags.server_host !== '' ? event.tags.server_host : null)
		?? 'unknown';
}

/** 通信の breadcrumb の接続先（相対 URL は 'shell'）と、伏せたパス。読めなければ null */
function requestOf(breadcrumb) {
	if (breadcrumb?.category !== 'fetch' && breadcrumb?.category !== 'xhr') return null;
	const url = breadcrumb.data?.url;
	if (typeof url !== 'string' || url === '') return null;
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
		const path = shapeRequestPath(url);
		return path == null ? null : { host: 'shell', path };
	}
	try {
		const u = new URL(url);
		return { host: u.host.toLowerCase(), path: shapeRequestPath(u.pathname) ?? '/' };
	} catch {
		return null;
	}
}

const MAX_FAILURE_PATHS = 8;

/**
 * 直前の通信の記録から、接続先 host への失敗した通信（応答の無い fetch / xhr）をパスごとに数える（2026-12-20、Plan 0015 項目 3）。
 * host が 'unknown' ならホストを問わない。新しい失敗から順に、パスは MAX_FAILURE_PATHS 種類まで。
 * @returns {{ last: string|null, counts: Record<string, number>, distinct: number }}
 *   last は最後に失敗した通信のパス、counts はパスごとの件数、distinct は失敗したパスの種類の数（上限で切る前）
 */
export function failedRequestsTo(breadcrumbs, host) {
	const counts = {};
	const seen = new Set();
	let last = null;
	if (!Array.isArray(breadcrumbs)) return { last, counts, distinct: 0 };
	for (let i = breadcrumbs.length - 1; i >= 0; i--) {
		const b = breadcrumbs[i];
		if (b?.data?.status_code != null) continue;
		const req = requestOf(b);
		if (req == null || (host !== 'unknown' && req.host !== host)) continue;
		last ??= req.path;
		seen.add(req.path);
		if (req.path in counts) counts[req.path] += 1;
		else if (Object.keys(counts).length < MAX_FAILURE_PATHS) counts[req.path] = 1;
	}
	return { last, counts, distinct: seen.size };
}

/**
 * 失敗の広がり（タグ network_scope）。失敗したパスが 1 種類なら 'one-endpoint'（特定の API だけ。io の /api/usage の CORS
 * 〔MISSRIRICA-1Q〕のような直せる原因の手がかり）、2 種類以上なら 'many-endpoints'（サーバーに届かない・端末の通信の不調）、
 * 記録に無ければ 'unknown'
 */
export function networkFailureScope(distinct) {
	if (distinct === 1) return 'one-endpoint';
	if (distinct >= 2) return 'many-endpoints';
	return 'unknown';
}

export function networkFailureFingerprint(host, variant) {
	return ['network', String(host ?? 'unknown'), String(variant ?? 'none')];
}

/**
 * beforeSend の中で、通信の失敗のイベントをまとめる形に書き換える。
 * fingerprint を ['network', ホスト, variant] にし、level を warning にし、タグ network_host を付ける。
 * 2026-12-20（Plan 0015 項目 3）から、どの API が落ちたかをタグ network_endpoint（最後に失敗した通信のパス。id は伏せる）・
 * network_scope（失敗したパスが 1 種類か複数か）と extra network_failures（パスごとの件数）に載せる。
 * fingerprint には入れない: 実際の報告（MISSRIRICA-7D・7S など）では、サーバーに届かないときに meta・i・timeline などが
 * まとめて落ち、例外を投げたのがどの API かはたまたまで決まる。パスで分けると同じ障害が呼び出しごとの issue に割れるため、
 * 一覧のタグの内訳で「特定の API だけか」を見る
 */
export function rewriteNetworkFailureEvent(event, { variant } = {}) {
	const host = networkFailureHost(event);
	event.fingerprint = networkFailureFingerprint(host, variant);
	event.level = 'warning';
	const failures = failedRequestsTo(event?.breadcrumbs, host);
	event.tags = {
		...event.tags,
		network_host: host,
		network_endpoint: failures.last == null ? 'unknown' : requestPathTag(failures.last),
		network_scope: networkFailureScope(failures.distinct),
	};
	if (failures.last != null) event.extra = { ...event.extra, network_failures: failures.counts };
	return host;
}
