// Sentry に送らない報告の判定（beforeSend から使う）。
// CLAUDE.repo.md の「Sentry チェックをするときは、毎回フィルタの更新を検討する」に従って足す。
// 落とすのは MissRirica では直せないものに限り、何を落としたかと理由をここに書く

// AiScript（@syuilo/aiscript）のエラーの name。0.19 系・1.x 系とも同じ（built/esm/error.js）。
// '' は利用者のスクリプトが Core:abort などで自分で投げたもの（AiScriptUserError）
const AISCRIPT_ERROR_NAMES = new Set(['AiScript', 'Internal', 'Syntax', 'Type', 'Namespace', 'Runtime', 'Host', '']);

// 開発用の接続先（orb-dev-server の devN.localhost、OrbStack の *.orb.local など）
const DEV_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$|\.(localhost|orb\.local|test)$/;

/**
 * 開発・検証の環境からの報告か。2026-12-04 追加（オーナー指示「少なくともメール通知止めたい」）。
 * dev-server や Playwright での確認が既定オンのエラー報告で送られ、通知メールになっていた
 * （MISSRIRICA-10・M・P など）。environment が web（製品のアプリは ios / android）か、
 * 接続先（server_host タグ）が開発用のホストなら送らない。
 * ソースマップの確認などで送りたいときは localStorage の ririca:sentryDevReports を 'on' にする
 */
export function isDevEvent(event, { optIn = false } = {}) {
	if (optIn) return false;
	if (event?.environment === 'web') return true;
	if (isSimulatorEvent(event)) return true;
	const host = event?.tags?.server_host;
	return typeof host === 'string' && DEV_HOST.test(host.replace(/:\d+$/, ''));
}

// Android エミュレータの WebView の UA に入る機種名（sdk_gphone64_arm64・sdk_gphone_x86_64 など。
// 古いイメージは「Android SDK built for x86」）
const ANDROID_EMULATOR_UA = /\bsdk_gphone|Android SDK built for /;

/**
 * iOS シミュレータ・Android エミュレータからの報告か。2026-12-06 追加（オーナー了承済み）。
 * 開発中の動作確認（シミュレータでの撮影・エミュレータでの検証）の報告が、本番のサーバーにつないでいると
 * 接続先では見分けられずに送られていた。シミュレータ・エミュレータは開発の環境とみなして送らない。
 * 判定（依存を増やさず、イベントに載っている情報だけで見る）:
 *   1. contexts.device.simulator === true — @sentry/capacitor の DeviceContext の integration が、ネイティブの SDK の
 *      端末情報（iOS は sentry-cocoa、Android は sentry-java の DeviceInfoUtil の isEmulator）を beforeSend より前に
 *      JS のイベントに合わせる。実機の iOS・Android のイベントには simulator: false が載っていることを確かめた（MISSRIRICA-2T・15）
 *   2. 1 が無いとき（ネイティブの SDK が未初期化・enableNative がオフ）は、Android エミュレータだけ UA の機種名で見る。
 *      iOS シミュレータの WKWebView の UA は実機と同じで、UA では見分けられない
 */
export function isSimulatorEvent(event) {
	if (event?.contexts?.device?.simulator === true) return true;
	const ua = userAgentOf(event);
	return typeof ua === 'string' && ANDROID_EMULATOR_UA.test(ua);
}

function userAgentOf(event) {
	const headers = event?.request?.headers;
	if (headers == null || typeof headers !== 'object') return null;
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === 'user-agent') return value;
	}
	return null;
}

/**
 * Misskey の API のエラーのうち、利用者の操作がサーバー側の状態とぶつかっただけのもの（code が ALREADY_ で始まる）か。
 * 2026-12-06 追加（オーナー了承済み）。例: ALREADY_CLIPPED（クリップ済みのノートをもう一度クリップ）・ALREADY_FAVORITED・
 * ALREADY_REACTED・ALREADY_FOLLOWING・ALREADY_EXPIRED（締め切ったアンケートへの投票）など。
 * 二重押し・別の端末での操作・画面の表示が古いことで起きる、サーバーが正しく断った結果で、MissRirica の不具合ではない。
 * PERMISSION_DENIED・INVALID_PARAM・NO_SUCH_* などは、権限の不足や画面の作りの不具合の手がかりなので落とさない
 * @param {unknown} reason isMisskeyApiError（misskey-api-error.js）を満たす値
 */
export function isAlreadyStateApiError(reason) {
	return reason != null && typeof reason === 'object' && typeof reason.code === 'string' && reason.code.startsWith('ALREADY_');
}

/**
 * 利用者のスクリプト（プラグイン・Play・ウィジェット）の AiScript の実行時エラーか。
 * 2026-12-04 追加（MISSRIRICA-Z「Runtime: Cannot read prop of null」）。スクリプトの書き手の問題で、
 * MissRirica では直せないため送らない。
 * 圧縮でクラス名は消えるので、AiScriptError がクラスのフィールドとして必ず持つ自前の `info` と
 * `name` の組で見分ける（素の Error・TypeError などは `info` を持たず、name も 'TypeError' のように違う）
 */
export function isAiScriptError(err) {
	if (err == null || typeof err !== 'object') return false;
	if (!(err instanceof Error)) return false;
	return Object.hasOwn(err, 'info') && AISCRIPT_ERROR_NAMES.has(err.name);
}

// 前面に戻ってから、通信の失敗を端末の状態によるものとみなす時間
export const FOREGROUND_GRACE_MS = 5_000;

/**
 * 通信そのものの失敗（network-failure.js の isNetworkFailureEvent）のうち、端末の状態によるもので送らないものか。
 * 2026-12-05 追加（オーナー了承済み）。送る時点で次のどれかに当たるものを落とす:
 *   - navigator.onLine が false（機内モード・圏外）
 *   - document.visibilityState が 'hidden'（裏に回っている。OS が通信を止める）
 *   - 前面に戻って（visibilitychange で visible・App の resume）から FOREGROUND_GRACE_MS 以内
 *     （裏で止められていた通信が、戻った瞬間にまとめて失敗として返ってくる）
 * どれも端末の通信の問題で、MissRirica やサーバーでは直せない。それ以外の通信の失敗は落とさず、
 * 接続先のホストと variant ごとに 1 つの issue にまとめて warning で送る（CORS や前段での拒否など、直せる原因を見るため）
 * @param {{ online?: boolean, visibilityState?: string, msSinceForeground?: number|null }} state
 */
export function shouldDropNetworkFailure({ online, visibilityState, msSinceForeground } = {}) {
	if (online === false) return true;
	if (visibilityState === 'hidden') return true;
	return typeof msSinceForeground === 'number' && msSinceForeground >= 0 && msSinceForeground < FOREGROUND_GRACE_MS;
}

/**
 * 呼び出し側が自分で止めた通信・処理（AbortController.abort()）の reject か。2026-12-07 追加（MISSRIRICA-3Y、オーナー了承済み）。
 * Misskey の画面は、画面を離れる・入力し直すなどで前の通信を abort し、その Promise を受け止めないことがある。
 * 利用者の操作で意図して止めたもので、失敗ではない。name が AbortError のもの（DOMException・Error のどちらでも）を落とす。
 * AbortSignal.timeout の時間切れ（TimeoutError）は通信の失敗として扱うので対象外（boot-network.js の isNetworkFetchError）
 */
export function isAbortError(reason) {
	return reason != null && typeof reason === 'object' && reason.name === 'AbortError';
}
