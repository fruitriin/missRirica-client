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

export function networkFailureFingerprint(host, variant) {
	return ['network', String(host ?? 'unknown'), String(variant ?? 'none')];
}

/**
 * beforeSend の中で、通信の失敗のイベントをまとめる形に書き換える。
 * fingerprint を ['network', ホスト, variant] にし、level を warning にし、タグ network_host を付ける
 */
export function rewriteNetworkFailureEvent(event, { variant } = {}) {
	const host = networkFailureHost(event);
	event.fingerprint = networkFailureFingerprint(host, variant);
	event.level = 'warning';
	event.tags = { ...event.tags, network_host: host };
	return host;
}
