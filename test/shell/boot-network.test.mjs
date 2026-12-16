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
