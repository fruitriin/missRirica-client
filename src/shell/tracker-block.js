// 接続先のサーバーの管理者が設定したトラッキング（Google Analytics など）を、アプリの中では動かさない（2026-12-17 オーナー指示）。
//
// Misskey の画面は /api/meta の値で、サーバーの管理者が設定した解析・監視を読み込む。
// - 本家系（本家・mistems・CherryPick ほか 39 variant）: analytics.ts の initAnalytics が googleAnalyticsMeasurementId があると
//   `analytics` と `@analytics/google-analytics` を読み、googletagmanager.com の gtag.js を差し込む
//   （送り先は google-analytics.com・analytics.google.com・stats.g.doubleclick.net の /g/collect）
// - io・nijimiss: googleAnalyticsId があると vue-gtag（同じ gtag.js）、同意のダイアログ（MkTrackingConsent）、
//   API の所要時間（gtag の timing）、利用状況の報告（/api/usage）を動かす
// - 全 variant: sentryForFrontend があるとサーバーの管理者の Sentry（セッションの記録 replayIntegration を含みうる）を初期化する。
//   fork の telemetry.ts の止め（1f0f9e590b）は、Sentry を boot/common.ts の中で初期化する 10 variant
//   （2025.12.2・2026.3.2〜2026.6.0・cherrypick・yodangang・haibala・signalsky・taiyme・type4ny）では効いていない
//
// 止め方は 2 段。
// 1. 元から断つ: /api/meta の応答と、localStorage に控えた 'instance' から上の 3 つの値を null にする（stripTrackerMeta）。
//    画面は「サーバーに設定が無い」と見て、解析も Sentry も同意のダイアログも初期化しない。
//    Sentry の SDK はページの fetch を包みの外の素の fetch（iframe から取り出したもの）で送るので、2. では止められない
// 2. 念のための網: 既知の送り先（isTrackerUrl）への script・iframe・img の差し込みと src の設定、fetch・sendBeacon・XHR を止める。
//    止めたものは成功したように見せる（fetch は 204、sendBeacon は true、XHR は 204 で load、script と img は load を出す）。
//    Misskey の画面がエラーで止まらないことを優先し、例外は投げず、判定できないものは元のとおりに通す

/** /api/meta の応答から消す（null にする）値 */
export const TRACKER_META_KEYS = Object.freeze(['googleAnalyticsMeasurementId', 'googleAnalyticsId', 'sentryForFrontend']);

// ホスト名の末尾で比べる送り先（gtag.js の読み込み元と、GA4 の送り先）
const TRACKER_HOST_SUFFIXES = Object.freeze([
	'googletagmanager.com',
	'google-analytics.com',
	'analytics.google.com',
	'doubleclick.net',
]);
// www.google.com など、ホストだけでは決められない送り先（GA4 の同意モードの送信）
const TRACKER_GOOGLE_PATH = /^\/(?:ccm|g)\/collect(?:\/|$)/;

function hostMatches(hostname, suffix) {
	return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

/**
 * 送り先 raw（相対 URL も可。pageHref を基準に解釈する）が止める対象のトラッキングなら true。
 * 解釈できないものは false（手を出さない）
 */
export function isTrackerUrl(raw, pageHref) {
	if (raw == null) return false;
	let u;
	try {
		let s = typeof raw === 'string' ? raw : (raw.url ?? raw.href ?? String(raw));
		// 先に安く絞る（img の src の設定などで全部の URL がここを通る。対象はどれも google か doubleclick を含む）
		if (typeof s !== 'string' || !/google|doubleclick/i.test(s)) return false;
		// プロトコル相対（//host/…）は https として見る（iOS のページは capacitor: なので、そのまま解釈すると対象から外れる）
		if (/^\s*\/\//.test(s)) s = `https:${s.trim()}`;
		u = new URL(s, pageHref);
	} catch {
		return false;
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
	const host = u.hostname.toLowerCase();
	if (TRACKER_HOST_SUFFIXES.some((s) => hostMatches(host, s))) return true;
	if ((host === 'google.com' || host === 'www.google.com') && TRACKER_GOOGLE_PATH.test(u.pathname)) return true;
	return false;
}

/** 記録用のホスト名（クエリ・パスは残さない）。解釈できなければ '?' */
export function trackerHostOf(raw, pageHref) {
	try {
		return new URL(typeof raw === 'string' ? raw : (raw.url ?? raw.href ?? String(raw)), pageHref).hostname;
	} catch {
		return '?';
	}
}

/**
 * meta（/api/meta の応答・控えた instance）のトラッキングの設定を null にする。元のオブジェクトは変えない。
 * @returns {{ changed: boolean, value: any }} 消すものが無ければ changed: false で元のまま
 */
export function stripTrackerMeta(meta) {
	if (meta == null || typeof meta !== 'object' || Array.isArray(meta)) return { changed: false, value: meta };
	const hit = TRACKER_META_KEYS.filter((k) => meta[k] != null);
	if (hit.length === 0) return { changed: false, value: meta };
	const value = { ...meta };
	for (const k of hit) value[k] = null;
	return { changed: true, value };
}

/** 送り先が別オリジン（接続先サーバー）の /api/meta か */
export function isMetaRequest(raw, pageHref) {
	try {
		const u = new URL(typeof raw === 'string' ? raw : (raw.url ?? String(raw)), pageHref);
		const page = new URL(pageHref);
		const sameOrigin = `${u.protocol}//${u.host}` === `${page.protocol}//${page.host}`;
		return !sameOrigin && /^\/api\/meta\/?$/.test(u.pathname);
	} catch {
		return false;
	}
}

/**
 * /api/meta の応答から、トラッキングの設定を外した Response を返す。外すものが無い・JSON でない・読めないときは元の res を返す
 * @param {Response} res
 * @param {typeof Response} ResponseCtor
 */
export async function rewriteMetaResponse(res, ResponseCtor = globalThis.Response) {
	try {
		if (res == null || !res.ok || ResponseCtor == null) return res;
		const type = res.headers?.get?.('content-type') ?? '';
		if (type !== '' && !/json/i.test(type)) return res;
		const body = await res.clone().json();
		const { changed, value } = stripTrackerMeta(body);
		if (!changed) return res;
		return new ResponseCtor(JSON.stringify(value), { status: res.status, statusText: res.statusText, headers: res.headers });
	} catch {
		return res;
	}
}

/**
 * localStorage に控えた instance（本家 instance.ts が起動時に読む。1 時間以内なら /api/meta を取り直さない）から
 * トラッキングの設定を外す。消したら true
 */
export function sanitizeCachedInstance(storage, key = 'instance') {
	try {
		const raw = storage?.getItem?.(key);
		if (raw == null) return false;
		const { changed, value } = stripTrackerMeta(JSON.parse(raw));
		if (!changed) return false;
		storage.setItem(key, JSON.stringify(value));
		return true;
	} catch {
		return false;
	}
}

function srcOf(node) {
	try {
		if (node == null || node.nodeType !== 1) return null;
		const tag = node.localName;
		if (tag !== 'script' && tag !== 'iframe' && tag !== 'img') return null;
		return node.getAttribute?.('src') ?? node.src ?? null;
	} catch {
		return null;
	}
}

/**
 * 既知の送り先への読み込みと送信を止める（2. 念のための網）。
 * @param {object} win window（fetch・navigator・XMLHttpRequest・Node・Element・HTML*Element を見る）
 * @param {(info: { kind: string, host: string }) => void} [onBlocked] 止めたときに呼ぶ（ホスト名だけ渡す）
 * @returns {string[]} 包んだもの（テスト・診断用）
 */
export function installTrackerBlock(win, onBlocked = () => {}) {
	const installed = [];
	// 二重に包まない（包みが重なると止めた記録が重なる）
	if (win == null || win.__riricaTrackerBlock === true) return installed;
	try { win.__riricaTrackerBlock = true; } catch { /* 印を付けられなくても包む */ }
	const pageHref = () => {
		try { return win.location.href; } catch { return 'http://localhost/'; }
	};
	const blocked = (kind, raw) => {
		try { onBlocked({ kind, host: trackerHostOf(raw, pageHref()) }); } catch { /* 記録できなくても止める */ }
	};
	const later = (fn) => {
		try { win.setTimeout(fn, 0); } catch { /* 出せなければ出さない */ }
	};
	const fireLoad = (el) => later(() => {
		try { el.dispatchEvent(new win.Event('load')); } catch { /* 出せなくてもよい */ }
	});
	const isTracker = (raw) => {
		try { return isTrackerUrl(raw, pageHref()); } catch { return false; }
	};

	// fetch
	if (typeof win.fetch === 'function') {
		const previous = win.fetch;
		win.fetch = function (input, init) {
			let target = null;
			try { target = typeof input === 'string' ? input : (input?.url ?? String(input)); } catch { /* 解釈できなければ通す */ }
			if (target != null && isTracker(target)) {
				blocked('fetch', target);
				try { return Promise.resolve(new win.Response(null, { status: 204 })); } catch { /* Response が無ければ通す */ }
			}
			const pending = previous.call(this, input, init);
			let meta = false;
			try { meta = target != null && isMetaRequest(target, pageHref()); } catch { /* 通す */ }
			if (!meta) return pending;
			return pending.then((res) => rewriteMetaResponse(res, win.Response));
		};
		installed.push('fetch');
	}

	// navigator.sendBeacon
	const navProto = win.Navigator?.prototype;
	const beaconOwner = navProto != null && typeof navProto.sendBeacon === 'function' ? navProto
		: (typeof win.navigator?.sendBeacon === 'function' ? win.navigator : null);
	if (beaconOwner != null) {
		const original = beaconOwner.sendBeacon;
		Object.defineProperty(beaconOwner, 'sendBeacon', {
			configurable: true,
			writable: true,
			value: function sendBeacon(url, data) {
				if (isTracker(url)) {
					blocked('beacon', url);
					return true;
				}
				return original.call(this, url, data);
			},
		});
		installed.push('sendBeacon');
	}

	// XMLHttpRequest
	const xhrProto = win.XMLHttpRequest?.prototype;
	if (xhrProto != null && typeof xhrProto.open === 'function' && typeof xhrProto.send === 'function') {
		const originalOpen = xhrProto.open;
		const originalSend = xhrProto.send;
		const targets = new WeakMap();
		xhrProto.open = function (method, url, ...rest) {
			try {
				// 前に止めたときの見せかけ（下の send）を外す
				if (targets.has(this)) {
					for (const k of ['readyState', 'status', 'responseText']) delete this[k];
				}
				if (isTracker(url)) targets.set(this, url);
				else targets.delete(this);
			} catch { /* 判定できなくても開く */ }
			return originalOpen.call(this, method, url, ...rest);
		};
		xhrProto.send = function (body) {
			const target = targets.get(this);
			if (target == null) return originalSend.call(this, body);
			blocked('xhr', target);
			// 送らずに、204 で終わったように見せる
			const xhr = this;
			later(() => {
				try {
					Object.defineProperty(xhr, 'readyState', { configurable: true, get: () => 4 });
					Object.defineProperty(xhr, 'status', { configurable: true, get: () => 204 });
					Object.defineProperty(xhr, 'responseText', { configurable: true, get: () => '' });
					for (const type of ['readystatechange', 'load', 'loadend']) xhr.dispatchEvent(new win.Event(type));
				} catch { /* 出せなくてもよい */ }
			});
			return undefined;
		};
		installed.push('xhr');
	}

	// script・iframe・img の差し込み（appendChild・insertBefore・append・prepend）
	const shouldDrop = (node) => {
		const src = srcOf(node);
		if (src == null || src === '' || !isTracker(src)) return false;
		blocked(node.localName, src);
		if (node.localName !== 'iframe') fireLoad(node);
		return true;
	};
	const nodeProto = win.Node?.prototype;
	if (nodeProto != null) {
		for (const name of ['appendChild', 'insertBefore']) {
			const original = nodeProto[name];
			if (typeof original !== 'function') continue;
			nodeProto[name] = function (node, ...rest) {
				// 差し込まなかった node を返す（本来の戻り値と同じ）
				if (shouldDrop(node)) return node;
				return original.call(this, node, ...rest);
			};
			installed.push(name);
		}
	}
	const elementProto = win.Element?.prototype;
	if (elementProto != null) {
		for (const name of ['append', 'prepend']) {
			const original = elementProto[name];
			if (typeof original !== 'function') continue;
			elementProto[name] = function (...nodes) {
				let kept = nodes;
				try { kept = nodes.filter((n) => !shouldDrop(n)); } catch { kept = nodes; }
				return original.apply(this, kept);
			};
			installed.push(name);
		}
		// setAttribute('src', …)（差し込み済みの要素の src を変えると読み込みが始まる）
		const originalSetAttribute = elementProto.setAttribute;
		if (typeof originalSetAttribute === 'function') {
			// 全要素・全属性の設定がここを通る（Vue の描画）。src 以外はすぐ元に渡す
			elementProto.setAttribute = function (name, value) {
				try {
					if (typeof name === 'string' && name.length === 3 && name.toLowerCase() === 'src') {
						const tag = this.localName;
						if ((tag === 'script' || tag === 'iframe' || tag === 'img') && isTracker(value)) {
							blocked(tag, value);
							if (tag !== 'iframe') fireLoad(this);
							return undefined;
						}
					}
				} catch { /* 判定できなければ元のとおり */ }
				return originalSetAttribute.call(this, name, value);
			};
			installed.push('setAttribute');
		}
	}

	// el.src = …（img は差し込まなくても src を入れた時点で読み込む）。
	// embed-relay.js（bootApp で入る）は、ここで包んだ iframe の src と setAttribute をさらに包む。こちらが先に入る前提
	// （順を逆にすると、embed-relay が掴んだ元の setter が止めを迂回する）
	for (const ctor of ['HTMLImageElement', 'HTMLScriptElement', 'HTMLIFrameElement']) {
		const proto = win[ctor]?.prototype;
		if (proto == null) continue;
		let desc;
		try { desc = Object.getOwnPropertyDescriptor(proto, 'src'); } catch { desc = null; }
		if (desc == null || typeof desc.set !== 'function' || desc.configurable === false) continue;
		Object.defineProperty(proto, 'src', {
			configurable: true,
			enumerable: desc.enumerable,
			get: desc.get,
			set(value) {
				if (isTracker(value)) {
					blocked(ctor === 'HTMLImageElement' ? 'img' : ctor === 'HTMLScriptElement' ? 'script' : 'iframe', value);
					if (ctor !== 'HTMLIFrameElement') fireLoad(this);
					return;
				}
				desc.set.call(this, value);
			},
		});
		installed.push(`${ctor}.src`);
	}

	return installed;
}
