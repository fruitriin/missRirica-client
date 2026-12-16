// frontend の起動エラー（boot.js の「読み込みに失敗しました」）の原因の見立て（2026-12-05）。
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/boot-network.test.mjs）。
//
// Android で、次のどれかの状態のときに meta・i・emojis などの API が全部 `TypeError: Failed to fetch` になり、
// 救済画面と Sentry への報告が出ていた（Sentry の boot-error の issue。mistems・2026.11.1 など）:
//   (a) アプリが裏に回った直後に画面が読み直され、裏で起動した（裏では通信が止められる）
//   (b) navigator.onLine が false（機内モード・圏外）
//   (c) ネイティブの診断（probeOriginNatively）が DNS 解決の失敗を記録した
//   (d) ネイティブの診断で、サーバーが 5xx を返した（2026-12-16、MISSRIRICA-6P。charisskey.com が Cloudflare Tunnel の
//       530・error 1033。サーバーが止まっている間は画面の fetch も ACAO の無い 5xx で全部失敗する）
// これらは端末の通信の問題で、MissRirica やサーバーの不具合ではない。救済画面（保存データを消す）を出さずに、
// 前面に戻ったとき・オンラインに戻ったときに一度だけ読み直す。読み直しても失敗したら従来どおり救済画面と報告を出す

// fetch が投げる「通信そのものの失敗」の文言（Chromium・WebKit・Firefox・React Native 系）
const NETWORK_ERROR_RE = /Failed to fetch|Load failed|NetworkError when attempting to fetch resource|Network request failed/i;

// ネイティブ（CapacitorHttp）の DNS 解決の失敗の文言。
// Android は java.net.UnknownHostException（`Unable to resolve host "…": No address associated with hostname`）、
// iOS は NSURLErrorCannotFindHost（-1003、`A server with the specified hostname could not be found.`）
const DNS_FAILURE_RE = /Unable to resolve host|No address associated with hostname|UnknownHostException|server with the specified hostname could not be found|NSURLErrorCannotFindHost|-1003\b/i;

/**
 * fetch が投げた失敗が「通信そのものの失敗」（サーバーまで届かない・応答が無い）か。
 * AbortSignal.timeout の時間切れ（DOMException の TimeoutError）も含める。機内モードの Android エミュレータで、
 * /api/meta だけが Failed to fetch ではなく `TimeoutError: signal timed out` になった（2026-12-05）。
 * 呼び出し側が自分で止めた AbortError は含めない
 */
export function isNetworkFetchError(error) {
	if (error == null || typeof error !== 'object') return false;
	if (error.name === 'TimeoutError') return true;
	if (error.name !== 'TypeError') return false;
	return NETWORK_ERROR_RE.test(String(error.message ?? ''));
}

/** ネイティブの診断の結果（文字列）が DNS 解決の失敗を示しているか */
export function isDnsFailureText(text) {
	return typeof text === 'string' && DNS_FAILURE_RE.test(text);
}

/**
 * 起動中の API 呼び出しの記録から、接続先の API が全部「通信そのものの失敗」だったかを返す。
 * 記録は { origin, path, outcome } の配列で、outcome は 'response'（何かしら応答があった。4xx・5xx を含む）/
 * 'network'（通信の失敗）/ 'error'（中断などほかの失敗）/ 'pending'（まだ終わっていない）。
 * シェル自身のオリジン（同梱のファイル）と /api/ 以外は数えない。終わった呼び出しが 1 つも無ければ false
 */
export function allApiFailedByNetwork(records, shellOrigin) {
	const api = (records ?? []).filter((r) => r != null
		&& r.origin !== shellOrigin
		&& typeof r.path === 'string' && r.path.startsWith('/api/')
		&& r.outcome !== 'pending');
	return api.length > 0 && api.every((r) => r.outcome === 'network');
}

/**
 * ネイティブの診断の結果（native-http.js の describeProbeResponse の 1 行）が、「サーバーは 2xx で応えるのに
 * Access-Control-Allow-Origin が無い」を示しているか（2026-12-07）。このときアプリの画面（WebView の fetch）からは
 * CORS で全部失敗する（Misskey 以外の実装など。Misskey の API は常に ACAO: * を返す）
 */
export function isCorsMissingProbeText(text) {
	if (typeof text !== 'string' || !/（ネイティブ）→ 2\d\d /.test(text)) return false;
	// 画面（WebView）の fetch で同じ /api/meta を取り直した結果があれば、それで決める（2026-12-07、MISSRIRICA-4B の調査）。
	// iOS の CapacitorHttp の応答からは Access-Control-Allow-Origin が見えず、acao=- だけでは CORS のある Misskey も
	// cors に入ってしまう（下見の 739c8c95bf と同じ）。時間切れ（web=timeout）は判断しない
	const web = /\bweb=(ok|blocked|timeout)\b/.exec(text)?.[1];
	if (web != null) return web === 'blocked';
	return /\bacao=- /.test(text);
}

/**
 * ネイティブの診断の結果（native-http.js の describeProbeResponse の 1 行）が、サーバーが 5xx を返したことを示しているか
 * （2026-12-16、MISSRIRICA-6P）。サーバーの停止（Cloudflare の 52x・Tunnel の 530、nginx の 502・503 など）で、
 * MissRirica でもアプリの通信でもなく、待つしかない
 */
export function isServerDownProbeText(text, instanceHost = null) {
	if (typeof text !== 'string' || !/（ネイティブ）→ 5\d\d /.test(text)) return false;
	// 接続先が分かるときは、接続先の診断だけを見る（別のオリジンの 5xx でサーバーの停止にしない）
	return instanceHost == null || text.startsWith(`診断 ${instanceHost}（`);
}

/** サーバーの停止（isServerDownProbeText）の待ちのあと、読み直すまでの時間 */
export const SERVER_DOWN_RETRY_MS = 30_000;

/**
 * 「つながったら読み直す」の待ちの表示の文言（docs/design.md に沿い、仕組みの語を出さない）。
 * サーバーの停止だけが当てはまるときは、端末の通信ではなくサーバーの側だと分かる文言にする
 * @param {string[]} reasons decideNetworkWait の reasons
 */
export function networkWaitMessage(reasons) {
	const list = reasons ?? [];
	// オフライン・DNS 解決の失敗が重なるときは端末の側の文言にする（裏に回っていただけならサーバーの文言を優先する）
	if (list.includes('server') && !list.includes('offline') && !list.includes('dns')) {
		return 'MissRirica: サーバーが応答していません。しばらくしてから読み込み直します。';
	}
	return 'MissRirica: 通信できませんでした。つながったら読み込み直します。';
}

/** boot.js の表示（#errors の中の文字）から ERROR CODE を順に取り出す */
export function parseBootErrorCodes(screenText) {
	if (typeof screenText !== 'string') return [];
	return [...screenText.matchAll(/ERROR CODE:\s*([A-Z0-9_]+)/g)].map((m) => m[1]);
}

/**
 * 起動エラーの原因の種類（Sentry の issue を分ける単位）。
 *   'cors'       — 接続先の API が全部通信の失敗で、ネイティブの診断ではサーバーが 2xx を返すのに
 *                  Access-Control-Allow-Origin が無い（アプリからの接続を受け付けないサーバー。isCorsMissingProbeText）
 *   'server-down' — 接続先の API が全部通信の失敗で、ネイティブの診断ではサーバーが 5xx を返す（サーバーの停止。isServerDownProbeText。
 *                  2026-12-16、MISSRIRICA-6P）
 *   'network'    — 接続先の API が全部通信の失敗（端末の通信・前段での拒否など、サーバーに届いていない）
 *   'storage-full' — 起動中に localStorage の容量超過（QuotaExceededError）が起きた。IndexedDB が使えず、Misskey の画面が
 *                  localStorage に逃げて書ききれなかったもの（2026-12-16、MISSRIRICA-6S・6R。storage-full.js）
 *   'app-import' — boot.js の APP_IMPORT（frontend のスクリプトの読み込み・初期化の失敗。`reading 'accounts'` など）
 *   'other'      — それ以外（API のエラー応答・JSON の解析の失敗など）
 * API が全部届いていないときの APP_IMPORT は、通信の失敗の結果（meta・i が無くて初期化で落ちる）なので 'network' にする
 * @param {{ quotaExceeded?: boolean }} state quotaExceeded は起動中の失敗に容量超過があったか（launcher.js が数える）
 */
export function classifyBootError({ apiRecords, shellOrigin, screenText, probeTexts = [], instanceHost = null, quotaExceeded = false }) {
	if (allApiFailedByNetwork(apiRecords, shellOrigin)) {
		const probes = probeTexts ?? [];
		if (probes.some(isCorsMissingProbeText)) return 'cors';
		if (probes.some((t) => isServerDownProbeText(t, instanceHost))) return 'server-down';
		return 'network';
	}
	if (quotaExceeded) return 'storage-full';
	if (parseBootErrorCodes(screenText).includes('APP_IMPORT')) return 'app-import';
	return 'other';
}

/**
 * 救済画面と報告を出さずに「つながったら読み直す」待ちにするか。
 * API が全部通信の失敗で、かつ (a) 起動中に裏に回った・裏で起動した (b) オフライン (c) DNS 解決の失敗
 * (d) サーバーの停止（ネイティブの診断が 5xx。reason は 'server'）のどれかに当たるとき。
 * すでに一度読み直したあと（retried）は待たない（無限の読み直しにしない）。
 * 戻り値の reasons は当てはまった状態（報告のタグと画面の文言に使う）
 * @param {{ apiRecords: object[], shellOrigin: string, wasHidden: boolean, online: boolean|undefined, probeTexts: string[], retried: boolean, instanceHost?: string|null }} state
 *   instanceHost は接続先のホスト（サーバーの停止の判定で、接続先の診断だけを見るため）
 * @returns {{ wait: boolean, reasons: string[] }}
 */
export function decideNetworkWait({ apiRecords, shellOrigin, wasHidden, online, probeTexts, retried, instanceHost = null }) {
	const reasons = [];
	if (wasHidden) reasons.push('hidden');
	if (online === false) reasons.push('offline');
	if ((probeTexts ?? []).some(isDnsFailureText)) reasons.push('dns');
	if ((probeTexts ?? []).some((t) => isServerDownProbeText(t, instanceHost))) reasons.push('server');
	const allNetwork = allApiFailedByNetwork(apiRecords, shellOrigin);
	return { wait: !retried && allNetwork && reasons.length > 0, reasons: allNetwork ? reasons : [] };
}

/** 待っている間に、いま読み直してよいか（前面にいて、オフラインでない） */
export function canRetryNow({ visibilityState, online }) {
	return visibilityState === 'visible' && online !== false;
}
