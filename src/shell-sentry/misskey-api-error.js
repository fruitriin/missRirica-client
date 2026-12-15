// Misskey の API のエラー（{ code, id, kind, message } のプレーンなオブジェクト）で reject され、
// 画面の中で受け止められなかったものを、Sentry で読める形に直す（2026-12-04、MISSRIRICA-K）。
// SDK の既定のままだと「Object captured as exception with keys: code, id, kind, message」とだけ
// 記録され、どのエラーか分からない。
//
// Sentry の SDK に依存しない部分だけを置き、node --test で確かめる（test/shell/misskey-api-error.test.mjs）

/**
 * Misskey の API のエラーか。次のどちらか:
 *   - 本家などの { code, id, kind, message } のプレーンなオブジェクト（Error ではなく、code と message が文字列）
 *   - tempura の MisskeyApiError（Error を継承し、name に code、endpoint に API の名前〔'notes/create' など〕を持つ。
 *     packages/frontend/src/utility/misskey-api.ts。2026-12-16、MISSRIRICA-45）。これを受け付けないと、tempura では
 *     ALREADY_* と管理用 API の権限不足のフィルタ・[API] の整形が効かなかった
 */
export function isMisskeyApiError(reason) {
	if (reason == null || typeof reason !== 'object') return false;
	if (reason instanceof Error) return isTempuraApiError(reason);
	return typeof reason.code === 'string' && typeof reason.message === 'string'
		&& ('id' in reason || 'kind' in reason);
}

/** tempura の MisskeyApiError（Error で、endpoint が文字列、name が code と同じ） */
function isTempuraApiError(reason) {
	return typeof reason.endpoint === 'string' && typeof reason.code === 'string' && reason.code !== ''
		&& reason.name === reason.code && typeof reason.message === 'string';
}

/**
 * 失敗した API のパス（/api/...）。reason が endpoint を持つ（tempura）ならそれを優先し、無ければ直前の breadcrumb から探す
 * （findApiEndpoint）。tempura の endpoint は 'admin/abuse-user-reports' のように /api/ を付けない名前なので、/api/ を付ける
 */
export function apiEndpointOf(reason, breadcrumbs) {
	const endpoint = reason != null && typeof reason === 'object' ? reason.endpoint : null;
	if (typeof endpoint === 'string' && endpoint !== '' && !endpoint.includes('://')) {
		const path = endpoint.replace(/^\/+/, '').replace(/[?#].*$/, '');
		return path.startsWith('api/') ? `/${path}` : `/api/${path}`;
	}
	return findApiEndpoint(breadcrumbs);
}

/** URL・トークンらしきものを伏せる（entry.js の scrubUrl と同じく、URL はホストとパスだけ残す） */
export function scrubText(text) {
	if (typeof text !== 'string') return text;
	return text
		.replace(/https?:\/\/[^\s"'<>）)]+/g, (m) => {
			try {
				const u = new URL(m);
				return `${u.protocol}//${u.host}${u.pathname}`;
			} catch {
				return m;
			}
		})
		// 長い英数字の並び（Misskey のトークンは 16 文字以上）を伏せる
		.replace(/\b[A-Za-z0-9]{16,}\b/g, '[伏せ字]');
}

/** 直前の breadcrumb から、失敗した API のパス（/api/...）を探す。失敗した通信を優先する */
export function findApiEndpoint(breadcrumbs) {
	if (!Array.isArray(breadcrumbs)) return null;
	const apiPath = (b) => {
		if (b?.category !== 'fetch' && b?.category !== 'xhr') return null;
		const url = b.data?.url;
		if (typeof url !== 'string') return null;
		let path;
		try {
			path = new URL(url, 'https://localhost').pathname;
		} catch {
			return null;
		}
		return path.startsWith('/api/') ? path : null;
	};
	let fallback = null;
	for (let i = breadcrumbs.length - 1; i >= 0; i--) {
		const path = apiPath(breadcrumbs[i]);
		if (path == null) continue;
		const status = breadcrumbs[i].data?.status_code;
		if (typeof status === 'number' && status >= 400) return path;
		fallback ??= path;
	}
	return fallback;
}

/** シェルの Sentry のバンドル（www/sentry.js。rewriteFrame で app:///sentry.js になる）のフレームか */
export function isSentryBundleFrame(frame) {
	return typeof frame?.filename === 'string' && /(^|\/)sentry\.js([?#]|$)/.test(frame.filename);
}

/** ファイルの手がかりが無いフレーム（[native code] など） */
function isOpaqueFrame(frame) {
	const name = frame?.filename;
	return name == null || name === '' || name === '[native code]' || name === 'native' || name === '<anonymous>';
}

/**
 * synthetic のスタックは SDK（sentry.js）の中で作った Error のもので、エラーの出どころを指さない。
 * sentry.js のフレームだけなら消す（frontend のフレームが混ざっていれば手がかりとして残す）。消したら true
 */
export function dropSentryOnlyStack(exception) {
	const frames = exception?.stacktrace?.frames;
	if (Array.isArray(frames) && frames.some(isSentryBundleFrame)
		&& frames.every((f) => isSentryBundleFrame(f) || isOpaqueFrame(f))) {
		delete exception.stacktrace;
		return true;
	}
	return false;
}

/**
 * beforeSend の中で、Misskey の API のエラーのイベントを読める形に書き換える。
 * 書き換えたら true を返す（対象でなければ何もしない）
 */
export function rewriteMisskeyApiErrorEvent(event, reason) {
	if (!isMisskeyApiError(reason)) return false;
	const code = reason.code;
	const message = scrubText(reason.message);
	const exception = event.exception?.values?.[0];
	if (exception != null) {
		exception.type = 'MisskeyApiError';
		exception.value = `Misskey API エラー ${code}: ${message}`;
		// SDK はプレーンなオブジェクトの reject に mechanism.synthetic: true を付ける。synthetic だと Sentry は
		// 題名に型ではなくスタックの関数名（圧縮後の「le」「oe」など）を使うので外し、「MisskeyApiError: …」と読めるようにする
		if (exception.mechanism != null && 'synthetic' in exception.mechanism) delete exception.mechanism.synthetic;
		dropSentryOnlyStack(exception);
	} else {
		event.message = `Misskey API エラー ${code}: ${message}`;
	}
	event.fingerprint = ['misskey-api-error', code];
	event.contexts = { ...event.contexts, misskey_api_error: { code, id: reason.id ?? null, kind: reason.kind ?? null, message } };
	// SDK が入れる __serialized__（元のオブジェクトの写し）は伏せていない message を含むので置き換える
	if (event.extra != null) delete event.extra.__serialized__;
	const endpoint = apiEndpointOf(reason, event.breadcrumbs);
	event.tags = { ...event.tags, misskey_api_error_code: code, ...(endpoint == null ? {} : { api_endpoint: endpoint }) };
	return true;
}

/** 同じ reason を 2 回送らないための記録（unhandledrejection の listener と SDK の両方が拾うとき） */
export function createSeenSet() {
	const seen = new WeakSet();
	return {
		/** 初めてなら記録して true。2 回目以降は false */
		first(reason) {
			if (reason == null || typeof reason !== 'object') return true;
			if (seen.has(reason)) return false;
			seen.add(reason);
			return true;
		},
	};
}
