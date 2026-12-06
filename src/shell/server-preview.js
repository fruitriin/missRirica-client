// サーバーの欄に入れた URL の下見（オーナー依頼 2026-12-04）。
// 入力が落ち着いたところで /api/meta を問い合わせ、サーバーの名前とアイコンを欄の下に出す。
// 特に「別のサーバーへ転送される URL」（例: gamelore.fun → misskey.gamelore.fun。転送で
// パスが落ちるので、そのまま使うとログインの API がトップページの HTML を受け取って失敗する）を
// 見分けて、正式な URL に置き換えられるようにする。
//
// 判定の手がかりは 2 つ:
//   1. 転送の行き先（ネイティブは CapacitorHttp の応答の url、Web は fetch の redirected と url）
//   2. meta の uri（サーバーが名乗る正式な URL）
// Web（開発プレビュー）では、転送の応答に CORS ヘッダが無いと fetch 自体が失敗して行き先が
// 読めない（つながらないときと見分けられない）。開発プレビューの制約として、その旨だけを出す。
//
// 画面に依存しない部分だけをここに置き、node --test で確かめる（test/shell/server-preview.test.mjs）


const ACCOUNT_RE =/^@?([A-Za-z0-9_.-]+)@([^\s@/]+\.[^\s@/]+)$/;

/**
 * サーバーの欄の値を読む。`@user@host`・`user@host` はアカウントの形式として分けて返す
 * （normalizeInstanceUrl はこの形でも host だけを取り出すのでログインは通るが、
 * ユーザー名の欄へ移せるよう知らせる）
 */
export function parseServerInput(raw) {
	const text = String(raw ?? '').trim();
	if (text === '') return { kind: 'empty' };
	const m = text.match(ACCOUNT_RE);
	if (m != null) return { kind: 'account', username: m[1], host: m[2].toLowerCase() };
	return { kind: 'url', text };
}

export function originOf(url) {
	if (typeof url !== 'string' || url === '') return null;
	try {
		const u = new URL(url);
		if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
		return u.origin;
	} catch {
		return null;
	}
}

/** 画面に出すホスト名（https は省き、http は origin のまま見せる） */
export function displayHost(origin) {
	try {
		const u = new URL(origin);
		return u.protocol === 'https:' ? u.host : u.origin;
	} catch {
		return String(origin);
	}
}

/** Misskey（と互換のサーバー）の meta らしいか */
function asMeta(body) {
	let data = body;
	if (typeof data === 'string') {
		try {
			data = JSON.parse(data);
		} catch {
			return null;
		}
	}
	if (data == null || typeof data !== 'object' || Array.isArray(data)) return null;
	if (typeof data.version !== 'string') return null;
	return data;
}

function isTimeoutError(error) {
	const name = error?.name ?? '';
	const message = String(error?.message ?? error ?? '');
	return name === 'TimeoutError' || /timed?\s*out|timeout/i.test(message);
}

/**
 * origin の /api/meta を 1 回問い合わせる。
 * request({ url, timeoutMs }) は { status, url, redirected, body } を返す（url は転送を辿ったあとの URL）。
 * 失敗は Error で、webBlocked が付いていれば「ブラウザでは確かめられない」（CORS かつながらないか）
 */
async function fetchMeta(origin, request, timeoutMs) {
	let res;
	try {
		res = await request({ url: `${origin}/api/meta`, timeoutMs });
	} catch (error) {
		if (isTimeoutError(error)) return { error: 'timeout' };
		return { error: error?.webBlocked === true ? 'blocked' : 'unreachable' };
	}
	const finalOrigin = originOf(res?.url) ?? origin;
	const meta = (res?.status ?? 200) < 400 ? asMeta(res?.body) : null;
	return {
		finalOrigin,
		redirected: res?.redirected === true || finalOrigin !== origin,
		meta,
		noCors: meta != null && lacksCorsHeader(res),
	};
}

/**
 * 応答に Access-Control-Allow-Origin が無いか（2026-12-07）。ネイティブの問い合わせ（応答のヘッダーが読める）でだけ判定する。
 * Misskey の API は Origin の有無によらず `Access-Control-Allow-Origin: *` を返す（ApiServerService の @fastify/cors）。
 * 無いサーバーは、/api/meta がネイティブでは 2xx でも、アプリの画面（WebView の fetch）からは CORS で全部失敗する
 * （Misskey 以外の実装・前段で CORS を外している構成。例: seiran.org）。headers が無ければ（Web の fetch）判定しない
 */
export function lacksCorsHeader(res) {
	const headers = res?.headers;
	if (headers == null || typeof headers !== 'object') return false;
	// ヘッダーを 1 つも取れない（プラグインの版違いなど）ときは判定しない。全サーバーに誤った案内を出さないため
	if (Object.keys(headers).length === 0) return false;
	const status = res?.status ?? 200;
	if (status < 200 || status >= 300) return false;
	return !Object.keys(headers).some((key) => key.toLowerCase() === 'access-control-allow-origin');
}

/**
 * MiAuth の権限の一覧が今の形になる前の版か（2026-12-07）。Misskey 13 系など 2023.12 より前のサーバーでは、
 * MissRirica が求める権限（チャット・クリップのお気に入りなど）の多くが無く、MiAuth のトークンでは使えない機能が増える。
 * 版を読めなければ false（案内しない）
 */
export function isOldMiauthServer(version) {
	if (typeof version !== 'string') return false;
	const m = /^(\d+)\.(\d+)\./.exec(version.trim());
	if (m == null) return false;
	const major = Number(m[1]);
	const minor = Number(m[2]);
	if (major < 2000) return true; // 12.x・13.x（年月の版の前）
	return major < 2023 || (major === 2023 && minor < 12);
}

/**
 * meta で captcha が有効か。有効なら、2 段階認証を使っていないアカウントのパスワードログインは
 * captcha で止まる（SigninApiService は twoFactorEnabled が false のときだけ captcha を検証する）。
 * シェルのモジュール同士の import は build-shell のキャッシュ対策（?v=）が付かないので、
 * signin-error.js からは import せず、ここに置く
 */
export function metaRequiresCaptcha(meta) {
	if (meta == null || typeof meta !== 'object') return false;
	return ['enableHcaptcha', 'enableMcaptcha', 'enableRecaptcha', 'enableTurnstile', 'enableTestcaptcha']
		.some((key) => meta[key] === true);
}

/** meta から画面に出す分だけを取り出す（アイコンは相対パスでも絶対 URL にする） */
export function summarizeMeta(meta, origin) {
	if (meta == null) return null;
	let iconUrl = null;
	if (typeof meta.iconUrl === 'string' && meta.iconUrl !== '') {
		try { iconUrl = new URL(meta.iconUrl, origin).href; } catch { iconUrl = null; }
	}
	return {
		name: typeof meta.name === 'string' && meta.name.trim() !== '' ? meta.name.trim() : null,
		iconUrl,
		// アイコン未設定のサーバーでも Misskey は /favicon.ico を返す
		fallbackIconUrl: `${origin}/favicon.ico`,
		// captcha が有効なサーバーでは、2 段階認証なしのパスワードログインが captcha で止まる
		captcha: metaRequiresCaptcha(meta),
		version: typeof meta.version === 'string' ? meta.version : null,
	};
}

/**
 * サーバーを下見する。戻り値の state:
 *   'ok'          … そのまま使える。server に名前・アイコン・版
 *                   （noCors: true なら、アプリの画面からの接続〔CORS〕を受け付けないサーバー。lacksCorsHeader）
 *   'moved'       … 別の URL が正式。to・via（'redirect' | 'uri'）・
 *                   server（行き先の名前・アイコン。取れなければ null）
 *   'not-misskey' … 応答はあるが Misskey の meta ではない
 *   'unreachable' / 'timeout'
 *   'blocked'     … Web（開発プレビュー）で読めなかった（CORS か、つながらないか。ブラウザでは見分けられない）
 * isLocalOrigin は開発ホストを見分ける関数（開発環境は meta の uri と接続先がずれやすいので、
 * uri だけを根拠にした置き換えは勧めない）
 */
export async function probeServer(origin, request, { timeoutMs = 8000, isLocalOrigin = () => false } = {}) {
	const first = await fetchMeta(origin, request, timeoutMs);
	if (first.error != null) return { state: first.error, from: origin };

	// 正式な URL を決める: 転送の行き先 → meta の uri の順に見る
	let to = null;
	let via = null;
	if (first.finalOrigin !== origin) {
		to = first.finalOrigin;
		via = 'redirect';
		// 転送先がパスを保って meta を返したなら、その uri をさらに優先する
		const uriOrigin = originOf(first.meta?.uri);
		if (uriOrigin != null && uriOrigin !== to) to = uriOrigin;
	} else if (first.meta != null) {
		const uriOrigin = originOf(first.meta.uri);
		if (uriOrigin != null && uriOrigin !== origin && !isLocalOrigin(origin)) {
			to = uriOrigin;
			via = 'uri';
		}
	}

	if (to == null) {
		if (first.meta == null) return { state: 'not-misskey', from: origin };
		return { state: 'ok', from: origin, server: summarizeMeta(first.meta, origin), ...(first.noCors ? { noCors: true } : {}) };
	}

	// 行き先の meta（名前・アイコン）。最初の応答がそのまま行き先の meta なら使い回す
	let targetMeta = null;
	let noCors = false;
	if (first.meta != null && first.finalOrigin === to) {
		targetMeta = first.meta;
		noCors = first.noCors;
	}
	if (targetMeta == null) {
		const second = await fetchMeta(to, request, timeoutMs);
		if (second.error == null && second.finalOrigin === to) {
			targetMeta = second.meta;
			noCors = second.noCors;
		}
	}
	return { state: 'moved', from: origin, to, via, server: summarizeMeta(targetMeta, to), ...(noCors ? { noCors: true } : {}) };
}

/**
 * 実際の通信。ネイティブ（iOS・Android）は CapacitorHttp で CORS の外から問い合わせ、
 * 転送を辿ったあとの url を得る。Web（開発プレビュー）は fetch を使う。
 * userAgent はネイティブの通信に付ける User-Agent を返す関数（launcher.js の user-agent.js。null なら付けない）
 */
export function createRequest(win = globalThis, { userAgent = async () => null } = {}) {
	const cap = win.Capacitor;
	const http = cap?.Plugins?.CapacitorHttp;
	if (http != null && typeof cap?.getPlatform === 'function' && cap.getPlatform() !== 'web') {
		return async ({ url, timeoutMs }) => {
			const ua = await userAgent().catch(() => null);
			const res = await http.request({
				url,
				method: 'POST',
				// Origin は付けない。Cloudflare などの前段が Referer と同じく Origin で拒むことがあり（2026-12-05 の misskey.io の Referer の前例）、
				// 下見が誤って失敗する。Misskey は Origin が無くても Access-Control-Allow-Origin: * を返すので、CORS の判定（lacksCorsHeader）もこれで足りる
				headers: { 'Content-Type': 'application/json', ...(ua != null ? { 'User-Agent': ua } : {}) },
				data: { detail: false },
				connectTimeout: timeoutMs,
				readTimeout: timeoutMs,
			});
			const finalUrl = typeof res.url === 'string' && res.url !== '' ? res.url : url;
			return { status: res.status, url: finalUrl, redirected: finalUrl !== url, body: res.data ?? null, headers: res.headers ?? {} };
		};
	}
	return async ({ url, timeoutMs }) => {
		try {
			const res = await win.fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ detail: false }),
				signal: AbortSignal.timeout(timeoutMs),
			});
			return { status: res.status, url: res.url || url, redirected: res.redirected, body: await res.text() };
		} catch (error) {
			if (isTimeoutError(error)) throw error;
			// ブラウザでは、つながらないときも CORS で読めないとき（転送の応答に CORS ヘッダが
			// 無い・サーバーが CORS を許していない）も同じ TypeError になり、見分けられない
			const wrapped = new Error(String(error?.message ?? error));
			wrapped.webBlocked = true;
			throw wrapped;
		}
	};
}
