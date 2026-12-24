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
 * 2026-12-16 に NOT_REACTED（リアクションしていないノートのリアクションを消そうとした）も足した（MISSRIRICA-2G、オーナー了承済み。
 * 付け外しを素早く繰り返して回数の上限にかかり、画面とサーバーの状態がずれたもの）。
 * 二重押し・別の端末での操作・画面の表示が古いことで起きる、サーバーが正しく断った結果で、MissRirica の不具合ではない。
 * PERMISSION_DENIED・INVALID_PARAM・NO_SUCH_* などは、権限の不足や画面の作りの不具合の手がかりなので落とさない
 * @param {unknown} reason isMisskeyApiError（misskey-api-error.js）を満たす値
 */
export function isAlreadyStateApiError(reason) {
	return reason != null && typeof reason === 'object' && typeof reason.code === 'string'
		&& (reason.code.startsWith('ALREADY_') || STATE_CONFLICT_CODES.has(reason.code));
}

/** ALREADY_* のほかに、利用者の操作とサーバーの状態がぶつかっただけとみなす code */
const STATE_CONFLICT_CODES = new Set(['NOT_REACTED']);

// 消えたノートへのリアクションとみなす API（付ける・外す・リアクションの一覧）
const NOTE_REACTION_ENDPOINTS = new Set(['/api/notes/reactions/create', '/api/notes/reactions/delete', '/api/notes/reactions']);

/**
 * 消えたノートへのリアクション（notes/reactions/create・delete・notes/reactions の NO_SUCH_NOTE）か。
 * 2026-12-25 追加（MISSRIRICA-4Y、オーナー了承済み）。タイムラインに残っているノートが、作者の削除・サーバーの削除で
 * もう無いときに、リアクションを付ける・外す・一覧を開くと出る。サーバーが正しく断った結果で、isAlreadyStateApiError と同じく
 * 画面の表示が古いことで起きるもので、MissRirica の不具合ではない。
 * notes/show などほかの API の NO_SUCH_NOTE は落とさない（共有・通知のタップで開くノートを取れない不具合の手がかりになる）
 * @param {unknown} reason isMisskeyApiError を満たす値
 * @param {{ endpoint?: string | null }} context 失敗した API のパス（/api/...。apiEndpointOf）
 */
export function isVanishedNoteReaction(reason, { endpoint } = {}) {
	return reason != null && typeof reason === 'object' && reason.code === 'NO_SUCH_NOTE'
		&& typeof endpoint === 'string' && NOTE_REACTION_ENDPOINTS.has(endpoint);
}

/**
 * リモートの投稿・ユーザーを URL で取りに行って取れなかった（ap/show の REQUEST_FAILED）か。
 * 2026-12-16 追加（MISSRIRICA-6W、オーナー了承済み）。検索欄に URL を入れたときなどに、サーバーが相手のサーバーから
 * 取れなかったという結果で、利用者の入力と相手のサーバーの都合で起きる。MissRirica では直せないため送らない
 * @param {unknown} reason isMisskeyApiError を満たす値
 * @param {{ endpoint?: string | null }} context 失敗した API のパス（/api/...。apiEndpointOf）
 */
export function isRemoteLookupFailure(reason, { endpoint } = {}) {
	return reason != null && typeof reason === 'object' && reason.code === 'REQUEST_FAILED' && endpoint === '/api/ap/show';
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

/**
 * 画面が隠れたために中断されたビュー遷移（document.startViewTransition）の reject か。2026-12-10 追加（MISSRIRICA-5D、オーナー了承済み）。
 * Misskey 本体の packages/frontend/src/theme.ts の applyTheme() が startViewTransition を呼んだ直後に画面が隠れると、
 * 「InvalidStateError: Transition was aborted because of invalid state. Document hidden」が誰にも受け取られずに出る
 * （本家 issue #16562。見た目に影響なし）。MissRirica では直せないので送らない。
 * name が InvalidStateError で、message に「Transition was aborted because of invalid state」を含むものだけを落とす
 * （後ろの「Document hidden」などの文言には依存しない）。ほかの InvalidStateError（IndexedDB など、シェルの不具合の可能性があるもの）は送る
 */
// 2026-12-13 追加（MISSRIRICA-5Z、オーナー了承済み）: iOS（WebKit）で、遷移の途中に画面の大きさが変わって飛ばされたときの
// 「Skipping view transition because viewport size changed.」も同じ applyTheme() の遷移なので落とす
// 2026-12-25 追加（MISSRIRICA-2A、オーナー了承済み）: iOS（WebKit）で、遷移の途中に画面が隠れた（裏に回った）ときの
// 「Skipping view transition because document visibility state has become hidden.」も同じ applyTheme() の遷移なので落とす
const VIEW_TRANSITION_ABORT_MESSAGES = [
	'Transition was aborted because of invalid state',
	'Skipping view transition because viewport size changed',
	'Skipping view transition because document visibility state has become hidden',
];

export function isViewTransitionAborted(reason) {
	return reason != null && typeof reason === 'object' && reason.name === 'InvalidStateError'
		&& typeof reason.message === 'string' && VIEW_TRANSITION_ABORT_MESSAGES.some((m) => reason.message.includes(m));
}

/**
 * Misskey の画面の起動から、接続先の API の成功（2xx の応答）がまだ 1 件も無い間の通信の失敗か。
 * 2026-12-08 追加（MISSRIRICA-4Q、オーナー了承済み）。nijimiss.moe で、アプリの起動直後（app_start_time とイベントの時刻の差が
 * 約 50ms）に API が全部 Load failed になった。端末側の一時的な通信不可で、起動の直後なので「前面に戻った直後」の判定
 * （shouldDropNetworkFailure。起動直後は前面に戻った時刻が無い）には当たらなかった。
 * 一度もつながっていない間の失敗は、起動の失敗として起動の経路（launcher.js の installBootErrorRescue。起動エラーの報告、
 * 通信できない起動の待ち表示と読み直し、ネイティブの診断）が扱うので、通信の失敗としては送らない。
 * 落としすぎないよう、次のときは送る:
 *   - API が 1 件でも成功したあとの通信の失敗（つながるサーバーで一部が失敗するのは、直せる原因の手がかりになる）
 *   - Misskey の画面の起動を始める前（Riricaメニュー）の失敗（起動の経路が扱わない）
 *   - 状態が分からないとき（apiState が無い）
 * 起動エラーの報告（kind: boot-error）や通信の失敗以外のエラーは、この判定を通らない（shape-event.js）
 * @param {{ booting?: boolean, apiSucceeded?: boolean }|null|undefined} apiState launcher.js の bootApiState()
 */
export function shouldDropNetworkFailureBeforeFirstApi(apiState) {
	return apiState != null && apiState.booting === true && apiState.apiSucceeded === false;
}

// 管理の権限が限られるトークンの種類（タグ token_kind。launcher.js の bootApp）。
// 'miauth' は MiAuth、'manual' は手入力のトークン。パスワードログイン（'native'）は含めない
const RESTRICTED_TOKEN_KINDS = new Set(['miauth', 'manual']);

/**
 * MiAuth・手入力のトークンで、管理用の API（/api/admin/…）が権限不足（PERMISSION_DENIED）になったものか。
 * 2026-12-08 追加（MISSRIRICA-31、オーナー了承済み）。bakedmochacha の管理者が MiAuth でログインし、
 * 管理画面の /api/admin/abuse-user-reports が PERMISSION_DENIED になった。MissRirica の MiAuth は管理の権限（read:admin:* など）を
 * 求めておらず（launcher.js の MIAUTH_PERMISSIONS）、手入力のトークンも管理の権限を持つとは限らない。管理画面を開いた
 * 結果としての権限不足で、MissRirica の不具合ではない。MiAuth のアカウントには、画面で権限が足りない旨の案内を出している
 * （src/shell/permission-hint.js）。
 * パスワードログイン（'native'）のトークンの PERMISSION_DENIED、/api/admin/ 以外の PERMISSION_DENIED は、
 * MissRirica の不具合（求める権限の漏れなど）の手がかりなので送る
 * @param {unknown} reason isMisskeyApiError（misskey-api-error.js）を満たす値
 * @param {{ tokenKind?: unknown, endpoint?: unknown }} context tokenKind はタグ token_kind、endpoint は失敗した API のパス
 *   （misskey-api-error.js の findApiEndpoint。タグ api_endpoint と同じもの）
 */
export function isRestrictedTokenAdminDenied(reason, { tokenKind, endpoint } = {}) {
	return reason != null && typeof reason === 'object' && reason.code === 'PERMISSION_DENIED'
		&& RESTRICTED_TOKEN_KINDS.has(tokenKind)
		&& typeof endpoint === 'string' && endpoint.startsWith('/api/admin/');
}

// 前面に戻る・裏に回る瞬間とみなす時間
export const VISIBILITY_CHANGE_GRACE_MS = 5_000;

/**
 * 前面に戻る・裏に回る瞬間（visibilitychange・App の resume / pause から VISIBILITY_CHANGE_GRACE_MS 以内、または裏に回っている間）の、
 * null・undefined での reject か。2026-12-16 追加（MISSRIRICA-5P・4N、オーナー了承済み）。
 * iOS の WebKit は裏に回ると IndexedDB の接続を切ることがあり、Misskey 本体が使う idb-keyval のトランザクションが
 * error なしで止まって reject(tx.error = null) になる。5P は前面に戻った 1 秒以内（app.lifecycle と同じ時刻）に来ていた。
 * MissRirica では直せず、画面も動き続けるので送らない。
 * 落とすのは値が null・undefined そのもので、かつ前面と裏の切り替えの前後だけ。それ以外の時刻の null の reject
 * （シェルや画面の不具合の手がかりになりうるもの）と、Error・オブジェクトでの reject は送る
 * @param {unknown} reason hint.originalException
 * @param {{ hasReason?: boolean, visibilityState?: string, msSinceVisibilityChange?: number|null }} state
 *   hasReason は hint に originalException があるか（undefined で reject されたときと、元の値が無いときを分ける）
 */
export function isEmptyRejectionAroundVisibilityChange(reason, { hasReason = false, visibilityState, msSinceVisibilityChange } = {}) {
	if (!hasReason || reason != null) return false;
	if (visibilityState === 'hidden') return true;
	return typeof msSinceVisibilityChange === 'number' && msSinceVisibilityChange >= 0 && msSinceVisibilityChange < VISIBILITY_CHANGE_GRACE_MS;
}
