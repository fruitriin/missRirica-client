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
//   (e) ネイティブの診断が、端末がオフライン（iOS の NSURLErrorNotConnectedToInternet、-1009）か TLS の失敗（-1200）を記録した
//       （2026-12-25、MISSRIRICA-6P・8K。navigator.onLine は true のままだった）
// これらは端末の通信の問題で、MissRirica やサーバーの不具合ではない。救済画面（保存データを消す）を出さずに、
// 前面に戻ったとき・オンラインに戻ったときに一度だけ読み直す。読み直しても失敗したら従来どおり救済画面と報告を出す。
//
// 裏での起動が一時的な失敗で止まったもの（decideBootInterrupted。2026-12-25、MISSRIRICA-55・70・3S・52・83）も同じ待ちにする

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

// ネイティブ（CapacitorHttp）の、端末がオフラインの失敗の文言。iOS の NSURLErrorNotConnectedToInternet（-1009）。
// 診断の 1 行には文言だけが入り、端末の言語で出る（日本語・英語）
const NATIVE_OFFLINE_RE = /インターネット接続がオフライン|Internet connection appears to be offline|NSURLErrorNotConnectedToInternet/i;
// ネイティブの TLS の失敗の文言。iOS の NSURLErrorSecureConnectionFailed（-1200）。古い iOS は「SSL エラー」の文言で出る。
// 圏外に近い・公衆無線 LAN のログイン前など、端末の通信の状態で起きる
const NATIVE_TLS_FAILURE_RE = /TLS\s*エラーが起きたため|TLS error caused the secure connection to fail|SSL\s*エラーが起きたため|An SSL error has occurred|NSURLErrorSecureConnectionFailed/i;

/**
 * ネイティブの診断の結果（文字列）が、端末の側で通信できないこと（オフライン・TLS の失敗）を示しているか（2026-12-25、MISSRIRICA-6P・8K）。
 * オフラインはどのホストの診断でも端末の状態なので数える。TLS の失敗は、接続先が分かるときは接続先の診断だけを見る
 * （ほかのホストの証明書の問題で、接続先の失敗を端末のせいにしない）
 */
export function isNativeOfflineText(text, instanceHost = null) {
	if (typeof text !== 'string' || !text.includes('（ネイティブ）→ 失敗')) return false;
	if (NATIVE_OFFLINE_RE.test(text)) return true;
	if (!NATIVE_TLS_FAILURE_RE.test(text)) return false;
	return instanceHost == null || text.startsWith(`診断 ${instanceHost}（`);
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
	// 裏での起動が途中で止まっただけ（decideBootInterrupted）。通信の問題ではないので、通信の文言にしない
	if (list.includes('interrupted')) return 'MissRirica: 読み込みが途中で止まりました。もう一度読み込みます。';
	// オフライン・DNS 解決の失敗が重なるときは端末の側の文言にする（裏に回っていただけならサーバーの文言を優先する）
	if (list.includes('server') && !list.includes('offline') && !list.includes('dns') && !list.includes('native-offline')) {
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
 * (d) サーバーの停止（ネイティブの診断が 5xx。reason は 'server'）
 * (e) ネイティブの診断で端末がオフライン・TLS の失敗（reason は 'native-offline'。navigator.onLine が true でも当たる）のどれかに当たるとき。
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
	if ((probeTexts ?? []).some((t) => isNativeOfflineText(t, instanceHost))) reasons.push('native-offline');
	const allNetwork = allApiFailedByNetwork(apiRecords, shellOrigin);
	return { wait: !retried && allNetwork && reasons.length > 0, reasons: allNetwork ? reasons : [] };
}

/** 待っている間に、いま読み直してよいか（前面にいて、オフラインでない） */
export function canRetryNow({ visibilityState, online }) {
	return visibilityState === 'visible' && online !== false;
}

// 裏での起動で、一時的に起きて読み直せば直る失敗（decideBootInterrupted）。
// IndexedDB の接続が切れた・トランザクションが無いまま読まれた（WebKit が裏に回ったアプリの IndexedDB を止める。idb-lost.js と同じ文言）
const INTERRUPTED_IDB_RE = /Attempt to get a record from database without an in-progress transaction|Connection to Indexed Database server lost/i;
// 画面が隠れたために飛ばされたビュー遷移（Misskey 本体の theme.ts の applyTheme()。noise-filter.js の isViewTransitionAborted と同じ）
const INTERRUPTED_VIEW_TRANSITION_RE = /Skipping view transition because document visibility state has become hidden|Transition was aborted because of invalid state/i;

/**
 * 起動中の失敗 1 件が、裏での起動で一時的に起きるものか（2026-12-25、MISSRIRICA-55・70・3S・52・83）。
 *   - IndexedDB の切断（「Attempt to get a record … without an in-progress transaction」など）
 *   - 画面が隠れたためのビュー遷移の中断（「Skipping view transition because document visibility state has become hidden」など）
 *   - 空の reject（null・undefined。WebKit の IndexedDB の切断で idb-keyval が reject(tx.error = null) になる）
 *   - ホストの付かない「Load failed」（応答の本文を読む途中で止められた。接続先の API の失敗はシェルがホストを付けるので、ここには来ない）
 * window の error（kind: 'error'）は、値が無いもの（読めないスクリプトのエラーなど）を一時的なものにしない
 * @param {{ kind: 'promise' | 'error', reason: unknown }} failure
 */
export function isInterruptedBootFailure(failure) {
	if (failure == null) return false;
	const { kind, reason } = failure;
	if (reason == null) return kind === 'promise';
	if (typeof reason !== 'object') return false;
	const name = String(reason.name ?? '');
	const message = String(reason.message ?? '');
	if (INTERRUPTED_IDB_RE.test(message)) return true;
	if (name === 'InvalidStateError' && INTERRUPTED_VIEW_TRANSITION_RE.test(message)) return true;
	return name === 'TypeError' && message.trim() === 'Load failed';
}

/**
 * 裏での起動が一時的な失敗で止まっただけか（2026-12-25、MISSRIRICA-55・70・3S・52・83。8P もおそらく同じ）。
 * 当たるときは救済画面・Sentry への報告を出さず、通信できない起動と同じ待ち（showNetworkWait）にして、前面に戻ったら一度だけ読み直す。
 * 以前は救済画面に入って同じ失敗を Sentry に送り、confirmAppReady も呼ばないので、問題の無いライブアップデートの版を巻き戻すことがあった。
 * 当たるのは次のすべてを満たすとき:
 *   - 起動中に裏に回った・裏で起動した（wasHidden）
 *   - まだ読み直していない（retried でない。読み直しても止まったら、従来どおり救済画面と報告を出す）
 *   - 記録した失敗が 1 件以上あり、記録しきれなかったもの（overflow）が無く、どれも isInterruptedBootFailure
 *   - boot.js の表示の ERROR CODE が SOMETHING_HAPPENED_IN_PROMISE だけ（APP_IMPORT などが出ていれば当てない。表示が無いのはよい）
 * @param {{ wasHidden: boolean, retried: boolean, failures: { kind: 'promise' | 'error', reason: unknown }[], overflow?: boolean, screenCodes?: string[] }} state
 * @returns {{ wait: boolean, reasons: string[] }} reasons は報告のタグと画面の文言に使う（当たれば ['hidden', 'interrupted']）
 */
export function decideBootInterrupted({ wasHidden, retried, failures, overflow = false, screenCodes = [] }) {
	const list = failures ?? [];
	const wait = wasHidden === true && retried !== true && overflow !== true
		&& list.length > 0 && list.every(isInterruptedBootFailure)
		&& (screenCodes ?? []).every((code) => code === 'SOMETHING_HAPPENED_IN_PROMISE');
	return wait ? { wait: true, reasons: ['hidden', 'interrupted'] } : { wait: false, reasons: [] };
}
