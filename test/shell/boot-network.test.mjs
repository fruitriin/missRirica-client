// 起動エラーの原因の見立て（src/shell/boot-network.js）と、Sentry の issue の分け方
// （src/shell-sentry/boot-error.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	allApiFailedByNetwork,
	canRetryNow,
	classifyBootError,
	decideNetworkWait,
	isDnsFailureText,
	isNetworkFetchError,
	parseBootErrorCodes,
} from '../../src/shell/boot-network.js';
import { bootErrorFingerprint, bootErrorTitle, normalizeBootCause } from '../../src/shell-sentry/boot-error.js';

const SHELL = 'https://localhost';
const SERVER = 'https://misskey.gamelore.fun';
const api = (path, outcome, origin = SERVER) => ({ origin, path, outcome });

// Sentry の boot-error（mistems、Android、裏に回った直後）と同じ並び
const ALL_NETWORK = [
	api('/vite/mistems/loader/boot.js', 'response', SHELL),
	api('/ririca-assets.json', 'response', SHELL),
	api('/api/meta', 'network'),
	api('/api/i/registry/get', 'network'),
	api('/api/i', 'network'),
	api('/api/emojis/stats', 'network'),
];
// APP_IMPORT（reading 'accounts'）のときは API は応答していた
const API_OK = [api('/api/meta', 'response'), api('/api/i/registry/get-all', 'response')];

test('isNetworkFetchError: fetch の「通信そのものの失敗」だけを拾う', () => {
	assert.equal(isNetworkFetchError(new TypeError('Failed to fetch')), true);
	assert.equal(isNetworkFetchError(new TypeError('Failed to fetch (misskey.io)')), true);
	assert.equal(isNetworkFetchError(new TypeError('Load failed')), true);
	assert.equal(isNetworkFetchError(new TypeError('NetworkError when attempting to fetch resource.')), true);
	assert.equal(isNetworkFetchError(new TypeError("Cannot read properties of undefined (reading 'accounts')")), false);
	// AbortSignal.timeout の時間切れは応答が無かったとみなす（機内モードで /api/meta がこうなった）
	const timeout = new Error('signal timed out');
	timeout.name = 'TimeoutError';
	assert.equal(isNetworkFetchError(timeout), true);
	// 呼び出し側が自分で止めたものは含めない
	const abort = new Error('The operation was aborted.');
	abort.name = 'AbortError';
	assert.equal(isNetworkFetchError(abort), false);
	assert.equal(isNetworkFetchError(null), false);
	assert.equal(isNetworkFetchError('Failed to fetch'), false);
});

test('isDnsFailureText: Android・iOS のネイティブの DNS 解決の失敗', () => {
	assert.equal(isDnsFailureText('診断 azkey.azuki.blue（ネイティブ）→ 失敗 Unable to resolve host "azkey.azuki.blue": No address associated with hostname'), true);
	assert.equal(isDnsFailureText('診断 example.com（ネイティブ）→ 失敗 A server with the specified hostname could not be found.'), true);
	assert.equal(isDnsFailureText('診断 misskey.io（ネイティブ）→ 403 cf-mitigated=challenge'), false);
	assert.equal(isDnsFailureText('診断 misskey.io（ネイティブ）→ 失敗 timeout'), false);
	assert.equal(isDnsFailureText(undefined), false);
});

test('allApiFailedByNetwork: 接続先の /api/ が全部通信の失敗のときだけ true', () => {
	assert.equal(allApiFailedByNetwork(ALL_NETWORK, SHELL), true);
	assert.equal(allApiFailedByNetwork(API_OK, SHELL), false);
	// 1 つでも応答があれば（4xx・5xx でも）サーバーには届いている
	assert.equal(allApiFailedByNetwork([...ALL_NETWORK, api('/api/notes/timeline', 'response')], SHELL), false);
	// 終わっていない呼び出しは数えない
	assert.equal(allApiFailedByNetwork([...ALL_NETWORK, api('/api/notes/timeline', 'pending')], SHELL), true);
	// 中断などほかの失敗が混ざれば通信の失敗とは言えない
	assert.equal(allApiFailedByNetwork([...ALL_NETWORK, api('/api/notes/timeline', 'error')], SHELL), false);
	// API の記録が無い・シェル自身のファイルだけ
	assert.equal(allApiFailedByNetwork([], SHELL), false);
	assert.equal(allApiFailedByNetwork([api('/vite/x.js', 'network', SHELL)], SHELL), false);
	assert.equal(allApiFailedByNetwork([api('/api/meta', 'network', SHELL)], SHELL), false);
	// 接続先の /api/ 以外（画像など）は数えない
	assert.equal(allApiFailedByNetwork([api('/files/a.webp', 'network')], SHELL), false);
	assert.equal(allApiFailedByNetwork(null, SHELL), false);
});

test('parseBootErrorCodes: boot.js の表示から ERROR CODE を取り出す', () => {
	assert.deepEqual(parseBootErrorCodes('ERROR CODE: APP_IMPORT\nTypeError: x {}\nERROR CODE: SOMETHING_HAPPENED_IN_PROMISE\nTypeError: Load failed {}'),
		['APP_IMPORT', 'SOMETHING_HAPPENED_IN_PROMISE']);
	assert.deepEqual(parseBootErrorCodes(''), []);
	assert.deepEqual(parseBootErrorCodes(null), []);
});

test('classifyBootError: 通信の失敗・APP_IMPORT・その他に分ける', () => {
	assert.equal(classifyBootError({ apiRecords: ALL_NETWORK, shellOrigin: SHELL, screenText: 'ERROR CODE: SOMETHING_HAPPENED_IN_PROMISE' }), 'network');
	assert.equal(classifyBootError({ apiRecords: API_OK, shellOrigin: SHELL, screenText: "ERROR CODE: APP_IMPORT\nTypeError: Cannot read properties of undefined (reading 'accounts') {}" }), 'app-import');
	// API が全部届いていないときの APP_IMPORT は通信の失敗の結果（seiran.org の CORS なしなど）
	assert.equal(classifyBootError({ apiRecords: ALL_NETWORK, shellOrigin: SHELL, screenText: 'ERROR CODE: APP_IMPORT\nERROR CODE: SOMETHING_HAPPENED_IN_PROMISE' }), 'network');
	assert.equal(classifyBootError({ apiRecords: API_OK, shellOrigin: SHELL, screenText: "ERROR CODE: SOMETHING_HAPPENED_IN_PROMISE\nSyntaxError: JSON Parse error: Expected '}'" }), 'other');
	assert.equal(classifyBootError({ apiRecords: [], shellOrigin: SHELL, screenText: 'ERROR CODE: FORCED_ERROR' }), 'other');
});

test('decideNetworkWait: API が全部通信の失敗で (a)(b)(c) のどれかなら待つ', () => {
	const base = { apiRecords: ALL_NETWORK, shellOrigin: SHELL, wasHidden: false, online: true, probeTexts: [], retried: false };
	assert.deepEqual(decideNetworkWait({ ...base, wasHidden: true }), { wait: true, reasons: ['hidden'] });
	assert.deepEqual(decideNetworkWait({ ...base, online: false }), { wait: true, reasons: ['offline'] });
	assert.deepEqual(decideNetworkWait({ ...base, probeTexts: ['診断 a（ネイティブ）→ 失敗 Unable to resolve host "a": No address associated with hostname'] }),
		{ wait: true, reasons: ['dns'] });
	assert.deepEqual(decideNetworkWait({ ...base, wasHidden: true, online: false }), { wait: true, reasons: ['hidden', 'offline'] });
});

test('decideNetworkWait: 前面・オンライン・DNS も引けているのに全部失敗（CORS・前段での拒否など）は待たない', () => {
	const base = { apiRecords: ALL_NETWORK, shellOrigin: SHELL, wasHidden: false, online: true, probeTexts: ['診断 misskey.io（ネイティブ）→ 403'], retried: false };
	assert.deepEqual(decideNetworkWait(base), { wait: false, reasons: [] });
	// navigator.onLine が分からない（undefined）ときはオフライン扱いにしない
	assert.deepEqual(decideNetworkWait({ ...base, online: undefined }), { wait: false, reasons: [] });
});

test('decideNetworkWait: API が応答しているなら、裏で起動していても待たない', () => {
	const res = decideNetworkWait({ apiRecords: API_OK, shellOrigin: SHELL, wasHidden: true, online: false, probeTexts: [], retried: false });
	assert.deepEqual(res, { wait: false, reasons: [] });
});

test('decideNetworkWait: 一度読み直したあとは待たない（救済画面と報告を出す）', () => {
	const res = decideNetworkWait({ apiRecords: ALL_NETWORK, shellOrigin: SHELL, wasHidden: true, online: false, probeTexts: [], retried: true });
	assert.equal(res.wait, false);
	// 報告に付ける状態は残す
	assert.deepEqual(res.reasons, ['hidden', 'offline']);
});

test('canRetryNow: 前面にいてオフラインでないときだけ読み直す', () => {
	assert.equal(canRetryNow({ visibilityState: 'visible', online: true }), true);
	assert.equal(canRetryNow({ visibilityState: 'visible', online: undefined }), true);
	assert.equal(canRetryNow({ visibilityState: 'hidden', online: true }), false);
	assert.equal(canRetryNow({ visibilityState: 'visible', online: false }), false);
});

test('Sentry の起動エラー: 原因の種類と variant で issue を分け、題名に原因を出す', () => {
	assert.deepEqual(bootErrorFingerprint('network', 'mistems'), ['boot-error', 'network', 'mistems']);
	assert.deepEqual(bootErrorFingerprint('app-import', 'mistems'), ['boot-error', 'app-import', 'mistems']);
	assert.notDeepEqual(bootErrorFingerprint('network', 'mistems'), bootErrorFingerprint('app-import', 'mistems'));
	assert.equal(bootErrorTitle('network', '2026.11.1'), 'frontend の起動に失敗（通信できない・API が全部失敗）: 2026.11.1');
	assert.equal(bootErrorTitle('app-import', 'mistems'), 'frontend の起動に失敗（APP_IMPORT・スクリプトの読み込みか初期化の失敗）: mistems');
	assert.equal(bootErrorTitle('other', 'io'), 'frontend の起動に失敗（その他）: io');
	// 知らない値・指定なし（古い launcher.js）は other
	assert.equal(normalizeBootCause(undefined), 'other');
	assert.equal(normalizeBootCause('toString'), 'other');
	assert.deepEqual(bootErrorFingerprint(undefined, 'io'), ['boot-error', 'other', 'io']);
});

test('CORS のヘッダーが無いサーバー（ネイティブでは 2xx・acao なし）は起動エラーの原因を cors にする', async () => {
	const { classifyBootError, isCorsMissingProbeText } = await import('../../src/shell/boot-network.js');
	const { normalizeBootCause, bootErrorTitle } = await import('../../src/shell-sentry/boot-error.js');
	const noAcao = '診断 seiran.example（ネイティブ）→ 200 server=nginx cf-mitigated=- acao=- type=application/json';
	const withAcao = '診断 misskey.io（ネイティブ）→ 200 server=cloudflare cf-mitigated=- acao=* type=application/json';
	const challenge = '診断 misskey.io（ネイティブ）→ 403 server=cloudflare cf-mitigated=challenge acao=- type=text/html 本文=<!DOCTYPE html>';
	assert.equal(isCorsMissingProbeText(noAcao), true);
	assert.equal(isCorsMissingProbeText(withAcao), false);
	assert.equal(isCorsMissingProbeText(challenge), false);
	assert.equal(isCorsMissingProbeText('診断 a.example（ネイティブ）→ 失敗 timeout'), false);
	// 画面の fetch で取り直した結果があればそれで決める（iOS では acao が見えない）
	const iosOk = '診断 nijimiss.example（ネイティブ）→ 200 server=- cf-mitigated=- acao=- type=application/json web=ok';
	assert.equal(isCorsMissingProbeText(iosOk), false);
	assert.equal(isCorsMissingProbeText(`${noAcao} web=blocked`), true);
	assert.equal(isCorsMissingProbeText(`${noAcao} web=timeout`), false);
	const apiRecords = [{ origin: 'https://seiran.example', path: '/api/meta', outcome: 'network' }];
	const base = { apiRecords, shellOrigin: 'capacitor://localhost', screenText: '' };
	assert.equal(classifyBootError({ ...base, probeTexts: [noAcao] }), 'cors');
	assert.equal(classifyBootError({ ...base, probeTexts: [challenge] }), 'network');
	assert.equal(classifyBootError(base), 'network');
	// API に応答があるときは cors にしない
	assert.equal(classifyBootError({ ...base, apiRecords: [{ ...apiRecords[0], outcome: 'response' }], probeTexts: [noAcao] }), 'other');
	assert.equal(normalizeBootCause('cors'), 'cors');
	assert.match(bootErrorTitle('cors', 'mistems'), /CORS なし/);
});

// MISSRIRICA-6P: charisskey.com が Cloudflare Tunnel の 530（error 1033）を返していた（2026-12-15）
const SERVER_DOWN = '診断 charisskey.com（ネイティブ）→ 530 server=cloudflare cf-mitigated=- acao=- type=text/plain 本文=error code: 1033';

test('isServerDownProbeText: ネイティブの診断が 5xx のときだけ true', async () => {
	const { isServerDownProbeText } = await import('../../src/shell/boot-network.js');
	assert.equal(isServerDownProbeText(SERVER_DOWN), true);
	assert.equal(isServerDownProbeText('診断 a.example（ネイティブ）→ 502 server=nginx cf-mitigated=- acao=- type=text/html'), true);
	assert.equal(isServerDownProbeText('診断 a.example（ネイティブ）→ 200 server=nginx cf-mitigated=- acao=* type=application/json'), false);
	assert.equal(isServerDownProbeText('診断 misskey.io（ネイティブ）→ 403 server=cloudflare cf-mitigated=challenge acao=- type=text/html'), false);
	assert.equal(isServerDownProbeText('診断 a.example（ネイティブ）→ 失敗 timeout 500ms'), false);
	assert.equal(isServerDownProbeText(undefined), false);
});

test('サーバーの停止（5xx）: 起動エラーの原因は server-down、待ちの表示にして読み直す', async () => {
	const { classifyBootError, networkWaitMessage, SERVER_DOWN_RETRY_MS } = await import('../../src/shell/boot-network.js');
	assert.equal(classifyBootError({ apiRecords: ALL_NETWORK, shellOrigin: SHELL, screenText: '', probeTexts: [SERVER_DOWN] }), 'server-down');
	// API に応答があるときは server-down にしない
	assert.equal(classifyBootError({ apiRecords: API_OK, shellOrigin: SHELL, screenText: '', probeTexts: [SERVER_DOWN] }), 'other');
	const base = { apiRecords: ALL_NETWORK, shellOrigin: SHELL, wasHidden: false, online: true, probeTexts: [SERVER_DOWN], retried: false };
	assert.deepEqual(decideNetworkWait(base), { wait: true, reasons: ['server'] });
	// 読み直したあとも 5xx なら待たない（救済画面と報告）
	assert.deepEqual(decideNetworkWait({ ...base, retried: true }), { wait: false, reasons: ['server'] });
	assert.ok(SERVER_DOWN_RETRY_MS >= 10_000);
	// 文言に仕組みの語を出さない（docs/design.md）
	assert.equal(networkWaitMessage(['server']), 'MissRirica: サーバーが応答していません。しばらくしてから読み込み直します。');
	assert.doesNotMatch(networkWaitMessage(['server']), /5\d\d|Cloudflare|HTTP/);
	assert.equal(networkWaitMessage(['hidden']), 'MissRirica: 通信できませんでした。つながったら読み込み直します。');
	// 裏に回っていただけなら、サーバーの停止の文言を優先する
	assert.equal(networkWaitMessage(['hidden', 'server']), 'MissRirica: サーバーが応答していません。しばらくしてから読み込み直します。');
	// 端末の通信の問題が重なるときは、端末の側の文言にする
	assert.equal(networkWaitMessage(['offline', 'server']), 'MissRirica: 通信できませんでした。つながったら読み込み直します。');
});

test('Sentry の起動エラー: サーバーの停止は host ごと・warning にまとめる', async () => {
	const { bootErrorFingerprint, bootErrorLevel, bootErrorTitle, normalizeBootCause } = await import('../../src/shell-sentry/boot-error.js');
	assert.equal(normalizeBootCause('server-down'), 'server-down');
	assert.deepEqual(bootErrorFingerprint('server-down', '2026.12.0', 'charisskey.com'), ['boot-error', 'server-down', 'charisskey.com']);
	assert.equal(bootErrorTitle('server-down', '2026.12.0', 'charisskey.com'), 'frontend の起動に失敗（サーバーが 5xx を返す・サーバーの停止）: charisskey.com');
	assert.equal(bootErrorLevel('server-down'), 'warning');
	assert.equal(bootErrorLevel('network'), 'error');
	// ほかの原因は今までどおり variant ごと（host を渡しても変わらない）
	assert.deepEqual(bootErrorFingerprint('network', 'mistems', 'charisskey.com'), ['boot-error', 'network', 'mistems']);
	assert.equal(bootErrorTitle('network', 'mistems', 'charisskey.com'), 'frontend の起動に失敗（通信できない・API が全部失敗）: mistems');
});

test('サーバーの停止の判定は、接続先が分かるときは接続先の診断だけを見る', async () => {
	const { classifyBootError, isServerDownProbeText } = await import('../../src/shell/boot-network.js');
	const other = '診断 cdn.example（ネイティブ）→ 503 server=nginx cf-mitigated=- acao=- type=text/html';
	assert.equal(isServerDownProbeText(SERVER_DOWN, 'charisskey.com'), true);
	assert.equal(isServerDownProbeText(other, 'charisskey.com'), false);
	// 接続先が分からないときは今までどおり
	assert.equal(isServerDownProbeText(other), true);
	assert.equal(classifyBootError({ apiRecords: ALL_NETWORK, shellOrigin: SHELL, screenText: '', probeTexts: [other], instanceHost: 'charisskey.com' }), 'network');
	const base = { apiRecords: ALL_NETWORK, shellOrigin: SHELL, wasHidden: false, online: true, retried: false, instanceHost: 'charisskey.com' };
	assert.deepEqual(decideNetworkWait({ ...base, probeTexts: [other] }), { wait: false, reasons: [] });
	assert.deepEqual(decideNetworkWait({ ...base, probeTexts: [other, SERVER_DOWN] }), { wait: true, reasons: ['server'] });
});

test('classifyBootError: 起動中の容量超過は storage-full（API が全部通信の失敗なら通信の側を優先する）', () => {
	assert.equal(classifyBootError({ apiRecords: API_OK, shellOrigin: SHELL, screenText: 'ERROR CODE: SOMETHING_HAPPENED_IN_PROMISE', quotaExceeded: true }), 'storage-full');
	assert.equal(classifyBootError({ apiRecords: API_OK, shellOrigin: SHELL, screenText: 'ERROR CODE: APP_IMPORT', quotaExceeded: true }), 'storage-full');
	assert.equal(classifyBootError({ apiRecords: ALL_NETWORK, shellOrigin: SHELL, screenText: '', quotaExceeded: true }), 'network');
	assert.equal(classifyBootError({ apiRecords: API_OK, shellOrigin: SHELL, screenText: '' }), 'other');
	assert.equal(normalizeBootCause('storage-full'), 'storage-full');
	assert.deepEqual(bootErrorFingerprint('storage-full', '2026.12.0', 'yodangang.express'), ['boot-error', 'storage-full', '2026.12.0']);
	assert.match(bootErrorTitle('storage-full', '2026.12.0', 'yodangang.express'), /IndexedDB が使えず localStorage が容量超過.*: 2026\.12\.0$/);
});

// 2026-12-25: ネイティブの診断で端末がオフライン・TLS の失敗（MISSRIRICA-6P・8K。navigator.onLine は true だった）
test('isNativeOfflineText: iOS のオフライン（-1009）と TLS の失敗（-1200）の文言を、日本語・英語とも拾う', async () => {
	const { isNativeOfflineText } = await import('../../src/shell/boot-network.js');
	// 6P（nicomedkey.cc）・8K（uneune.one）の診断の 1 行そのまま
	assert.equal(isNativeOfflineText('診断 nicomedkey.cc（ネイティブ）→ 失敗 インターネット接続がオフラインのようです。'), true);
	assert.equal(isNativeOfflineText('診断 uneune.one（ネイティブ）→ 失敗 TLSエラーが起きたため、セキュリティ保護された接続を確立できませんでした。', 'uneune.one'), true);
	assert.equal(isNativeOfflineText('診断 a.example（ネイティブ）→ 失敗 The Internet connection appears to be offline.'), true);
	assert.equal(isNativeOfflineText('診断 a.example（ネイティブ）→ 失敗 A TLS error caused the secure connection to fail.', 'a.example'), true);
	assert.equal(isNativeOfflineText('診断 a.example（ネイティブ）→ 失敗 An SSL error has occurred and a secure connection to the server cannot be made.', 'a.example'), true);
	// オフラインはどのホストの診断でも端末の状態（更新サーバーの診断に出ても数える）
	assert.equal(isNativeOfflineText('診断 ririca.riinswork.space（ネイティブ）→ 失敗 インターネット接続がオフラインのようです。', 'nicomedkey.cc'), true);
	// TLS の失敗は、接続先が分かるときは接続先の診断だけ
	assert.equal(isNativeOfflineText('診断 ririca.riinswork.space（ネイティブ）→ 失敗 TLSエラーが起きたため、セキュリティ保護された接続を確立できませんでした。', 'uneune.one'), false);
	// 応答があったもの・ほかの失敗は当てない
	assert.equal(isNativeOfflineText('診断 charisskey.com（ネイティブ）→ 530 server=cloudflare cf-mitigated=- acao=- type=text/plain 本文=error code: 1033'), false);
	assert.equal(isNativeOfflineText('診断 a.example（ネイティブ）→ 失敗 timeout'), false);
	assert.equal(isNativeOfflineText('診断 a.example（ネイティブ）→ 200 本文=インターネット接続がオフライン'), false);
	assert.equal(isNativeOfflineText(null), false);
});

test('decideNetworkWait: ネイティブの診断が端末のオフライン・TLS の失敗なら、navigator.onLine が true でも待つ（native-offline）', () => {
	const base = { apiRecords: ALL_NETWORK, shellOrigin: SHELL, wasHidden: false, online: true, retried: false, instanceHost: 'uneune.one' };
	assert.deepEqual(decideNetworkWait({ ...base, probeTexts: ['診断 uneune.one（ネイティブ）→ 失敗 TLSエラーが起きたため、セキュリティ保護された接続を確立できませんでした。'] }),
		{ wait: true, reasons: ['native-offline'] });
	assert.deepEqual(decideNetworkWait({ ...base, instanceHost: 'nicomedkey.cc', probeTexts: ['診断 nicomedkey.cc（ネイティブ）→ 失敗 インターネット接続がオフラインのようです。'] }),
		{ wait: true, reasons: ['native-offline'] });
	// API が応答しているなら待たない・読み直したあとは待たない
	assert.equal(decideNetworkWait({ ...base, apiRecords: API_OK, probeTexts: ['診断 uneune.one（ネイティブ）→ 失敗 The Internet connection appears to be offline.'] }).wait, false);
	assert.deepEqual(decideNetworkWait({ ...base, retried: true, probeTexts: ['診断 uneune.one（ネイティブ）→ 失敗 The Internet connection appears to be offline.'] }),
		{ wait: false, reasons: ['native-offline'] });
});

test('networkWaitMessage: 端末のオフライン（診断）が重なればサーバーの文言にしない。途中で止まっただけなら通信の文言にしない', async () => {
	const { networkWaitMessage } = await import('../../src/shell/boot-network.js');
	assert.equal(networkWaitMessage(['native-offline']), 'MissRirica: 通信できませんでした。つながったら読み込み直します。');
	assert.equal(networkWaitMessage(['server', 'native-offline']), 'MissRirica: 通信できませんでした。つながったら読み込み直します。');
	assert.equal(networkWaitMessage(['server']), 'MissRirica: サーバーが応答していません。しばらくしてから読み込み直します。');
	assert.equal(networkWaitMessage(['hidden', 'interrupted']), 'MissRirica: 読み込みが途中で止まりました。もう一度読み込みます。');
});

// 2026-12-25: 裏での起動の一時的な失敗（MISSRIRICA-55・70・3S・52・83）。Sentry の起動の失敗の details と同じ値で確かめる
const domException = (name, message) => Object.assign(new Error(message), { name });
const IDB_NO_TX = domException('UnknownError', 'Attempt to get a record from database without an in-progress transaction');
const VT_HIDDEN = domException('InvalidStateError', 'Skipping view transition because document visibility state has become hidden.');
const VT_ABORTED = domException('InvalidStateError', 'Transition was aborted because of invalid state. Document hidden');

test('isInterruptedBootFailure: 裏での起動で一時的に起きる失敗だけを拾う', async () => {
	const { isInterruptedBootFailure } = await import('../../src/shell/boot-network.js');
	const p = (reason) => ({ kind: 'promise', reason });
	assert.equal(isInterruptedBootFailure(p(IDB_NO_TX)), true); // 55・70
	assert.equal(isInterruptedBootFailure(p(domException('UnknownError', 'Connection to Indexed Database server lost. Refresh the page to try again'))), true);
	assert.equal(isInterruptedBootFailure(p(VT_HIDDEN)), true); // 52
	assert.equal(isInterruptedBootFailure(p(VT_ABORTED)), true); // 55（Android）
	assert.equal(isInterruptedBootFailure(p(null)), true); // 3S（[promise] null）
	assert.equal(isInterruptedBootFailure(p(undefined)), true);
	assert.equal(isInterruptedBootFailure(p(new TypeError('Load failed'))), true); // 83（本文を読む途中）
	// 接続先の API の通信の失敗（シェルがホストを付ける）は、通信の判定（decideNetworkWait）に任せる
	assert.equal(isInterruptedBootFailure(p(new TypeError('Load failed (mk.shrimpia.network)'))), false);
	assert.equal(isInterruptedBootFailure(p(new TypeError('Failed to fetch'))), false);
	// ほかの失敗は当てない
	assert.equal(isInterruptedBootFailure(p(new TypeError('Importing a module script failed.'))), false);
	assert.equal(isInterruptedBootFailure(p(domException('InvalidStateError', 'The object is in an invalid state.'))), false);
	assert.equal(isInterruptedBootFailure(p(new TypeError("Cannot read properties of undefined (reading 'accounts')"))), false);
	assert.equal(isInterruptedBootFailure(p('Load failed')), false);
	// window の error で値が無いもの（読めないスクリプトのエラーなど）は一時的なものにしない
	assert.equal(isInterruptedBootFailure({ kind: 'error', reason: null }), false);
	assert.equal(isInterruptedBootFailure({ kind: 'error', reason: IDB_NO_TX }), true);
	assert.equal(isInterruptedBootFailure(null), false);
});

test('decideBootInterrupted: 裏で起動して、失敗がどれも一時的なものなら待つ（報告しない）', async () => {
	const { decideBootInterrupted } = await import('../../src/shell/boot-network.js');
	const base = { wasHidden: true, retried: false, overflow: false, screenCodes: ['SOMETHING_HAPPENED_IN_PROMISE'] };
	const p = (reason) => ({ kind: 'promise', reason });
	const waiting = { wait: true, reasons: ['hidden', 'interrupted'] };
	// 55・70: IndexedDB の切断が 2〜3 件（2 件目からは Sentry の印付き）
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [p(IDB_NO_TX), p(IDB_NO_TX), p(IDB_NO_TX)] }), waiting);
	// boot.js の表示が無いとき（55 の 12-20 のイベント）
	assert.deepEqual(decideBootInterrupted({ ...base, screenCodes: [], failures: [p(IDB_NO_TX)] }), waiting);
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [p(VT_HIDDEN)] }), waiting); // 52
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [p(null)] }), waiting); // 3S
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [p(new TypeError('Load failed')), p(new TypeError('Load failed'))] }), waiting); // 83
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [p(VT_ABORTED), p(IDB_NO_TX), p(null)] }), waiting);
});

test('decideBootInterrupted: 前面での起動・読み直したあと・ほかの失敗が混ざる・記録しきれないときは待たない', async () => {
	const { decideBootInterrupted } = await import('../../src/shell/boot-network.js');
	const base = { wasHidden: true, retried: false, overflow: false, screenCodes: ['SOMETHING_HAPPENED_IN_PROMISE'], failures: [{ kind: 'promise', reason: IDB_NO_TX }] };
	const none = { wait: false, reasons: [] };
	// 7Y（前面での Load failed）は従来どおり救済画面と報告
	assert.deepEqual(decideBootInterrupted({ ...base, wasHidden: false, failures: [{ kind: 'promise', reason: new TypeError('Load failed') }] }), none);
	assert.deepEqual(decideBootInterrupted({ ...base, retried: true }), none);
	assert.deepEqual(decideBootInterrupted({ ...base, overflow: true }), none);
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [...base.failures, { kind: 'promise', reason: new TypeError("Cannot read properties of null (reading 'id')") }] }), none);
	// 失敗の記録が無い（boot.js の表示だけ）は、何が起きたか分からないので待たない
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [] }), none);
	// boot.js が APP_IMPORT を出していれば当てない（6X）
	assert.deepEqual(decideBootInterrupted({ ...base, screenCodes: ['APP_IMPORT', 'SOMETHING_HAPPENED_IN_PROMISE'] }), none);
	// window の error で boot.js が SOMETHING_HAPPENED を出したもの（スクリプトの実行時エラー）は、IndexedDB の文言でも当てない
	assert.deepEqual(decideBootInterrupted({ ...base, failures: [{ kind: 'error', reason: IDB_NO_TX }], screenCodes: ['SOMETHING_HAPPENED'] }), none);
});
