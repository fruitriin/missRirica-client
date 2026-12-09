// dev インスタンスのログイン経路検証を1コマンドに閉じ込める（Plan 0008）。
//
// 目的: エージェントのチャットやツール入力にトークン・パスワードの値を出さずに、
// 「signin-flow → ネイティブトークン → sw/register → sw/unregister」の経路を検証する。
// 値はすべてこのプロセス内で閉じ、出力は各ステップの OK / NG だけにする。
//
// ここで使う資格情報は dev 専用の固定値（orbdevadmintoken と同格の公開されたテスト値）で、
// 秘密ではない。本番インスタンスに対しては実行しないこと（signup を試みるため）。
//
// 使い方: node script/dev-login.mjs [instanceUrl]
//   既定 instanceUrl: http://dev1.localhost:3080
//   終了コード: 全ステップ OK なら 0、どこかで NG なら 1
//   注意: 本番 relay は SSRF 防御のため localhost / http:// の購読登録を 400 で拒否する。
//         実機・エミュレータからローカル開発ホストの push を検証するときは `cd relay && npx wrangler dev --env dev` を使う

// argv[2] がオプション（--show 等）の場合は既定の接続先にフォールバックする
const rawInstance = process.argv[2]?.startsWith('--') ? undefined : process.argv[2];
const instanceUrl = (rawInstance ?? 'http://dev1.localhost:3080').replace(/\/$/, '');

// 本番インスタンスへの誤爆ガード: ローカル開発ホスト以外は拒否する
// （固定パスワードでの signup 試行と管理トークン送信を含むため）
const hostname = new URL(instanceUrl).hostname;
const isLocal = hostname === 'localhost' || hostname === '127.0.0.1'
	|| hostname.endsWith('.localhost') || hostname.endsWith('.test') || hostname.endsWith('.orb.local');
if (!isLocal) {
	console.error(`NG: ${hostname} はローカル開発ホストではありません。このスクリプトは dev 専用です`);
	process.exit(1);
}

// dev 専用の固定テストユーザー（値は意図的にコミットされる。秘密にしない）
const DEV_USERNAME = 'pushtest01';
const DEV_PASSWORD = 'missririca-dev-pass';
// dev 環境共通の固定管理トークン（knowhow misskey-standalone-frontend.md 参照）。
// 登録が閉じている dev インスタンスで招待コードを発行するのに使う
const DEV_ADMIN_TOKEN = 'orbdevadmintoken';

let failed = false;

function report(step, ok, detail) {
	const mark = ok ? 'OK' : 'NG';
	console.log(`[${mark}] ${step}${detail ? ` — ${detail}` : ''}`);
	if (!ok) failed = true;
	return ok;
}

async function api(path, body) {
	const res = await fetch(`${instanceUrl}${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(15_000),
	});
	let json = null;
	try {
		json = await res.json();
	} catch { /* 空ボディ（204 等）は null のまま */ }
	return { status: res.status, json };
}

function errorDetail(r) {
	return `HTTP ${r.status}${r.json?.error?.message ? `: ${r.json.error.message}` : ''}`;
}

// --- 1. インスタンス疎通 -----------------------------------------------------
const meta = await api('/api/meta', {});
if (!report('インスタンス疎通（/api/meta）', meta.status === 200, meta.status === 200 ? instanceUrl : errorDetail(meta))) {
	process.exit(1);
}

// --- 2. テストユーザーの確保（signin → 無ければ signup） ---------------------
async function signin() {
	return api('/api/signin-flow', { username: DEV_USERNAME, password: DEV_PASSWORD });
}

let flow = await signin();
if (flow.status === 404) {
	// ユーザーが居ない → signup で作る。登録が閉じていれば管理トークンで招待コードを発行する
	let signup = await api('/api/signup', { username: DEV_USERNAME, password: DEV_PASSWORD });
	if (signup.status !== 200 && signup.status !== 204) {
		const invite = await api('/api/admin/invite/create', { i: DEV_ADMIN_TOKEN, count: 1 });
		const code = Array.isArray(invite.json) ? invite.json[0]?.code : invite.json?.code;
		if (typeof code === 'string') {
			signup = await api('/api/signup', { username: DEV_USERNAME, password: DEV_PASSWORD, invitationCode: code });
		}
	}
	report(`テストユーザー ${DEV_USERNAME} の作成（signup）`, signup.status === 200 || signup.status === 204, signup.status === 200 || signup.status === 204 ? undefined : errorDetail(signup));
	flow = await signin();
} else {
	report(`テストユーザー ${DEV_USERNAME} は既存`, true);
}

const token = flow.json?.finished === true && typeof flow.json.i === 'string' ? flow.json.i : null;
if (!report('パスワードログイン（signin-flow → ネイティブトークン）', token != null,
	token != null ? 'トークンはプロセス内に保持（出力しない）' : `${errorDetail(flow)}（固定パスワードと不一致の場合はこのユーザーを削除して再実行）`)) {
	process.exit(1);
}

// --- show モード: 指定 endpoint の購読がサーバー側に残っているかだけを確認 -----
// 使い方: node script/dev-login.mjs [instanceUrl] --show <endpoint>
const showIndex = process.argv.indexOf('--show');
if (showIndex !== -1) {
	const ep = process.argv[showIndex + 1];
	const show = await api('/api/sw/show-registration', { i: token, endpoint: ep });
	report('sw/show-registration', show.status === 200,
		show.status === 200 ? `登録あり userId=${show.json?.userId ?? '?'}` : errorDetail(show));
	console.log(failed ? '\n結果: NG あり' : '\n結果: すべて OK');
	process.exit(failed ? 1 : 0);
}

// --- 3. sw/register（secure: true をネイティブトークンで通す） ----------------
// endpoint は実在しない検証用 URL。毎回ユニークにして衝突を避ける
const endpoint = `https://dev.invalid/push-e2e/${Date.now()}`;
const auth = 'c3Bpa2VhdXRoMTIzNDU2';
const publickey = 'BDevLoginCheckKey0000000000000000000000000000000000000000000000000000000000000000000000-0000';
const reg = await api('/api/sw/register', {
	i: token,
	endpoint,
	auth,
	publickey,
	sendReadMessage: false,
});
report('sw/register（push 購読登録）', reg.status === 200 && (reg.json?.state === 'subscribed' || reg.json?.state === 'already-subscribed'),
	reg.status === 200 ? `state=${reg.json?.state}` : errorDetail(reg));

// --- 4. sw/unregister（後始末） ----------------------------------------------
// endpoint・auth・publickey の3つが必須（欠けると 400 Invalid param）
const unreg = await api('/api/sw/unregister', { i: token, endpoint, auth, publickey });
report('sw/unregister（検証購読の掃除）', unreg.status === 200 || unreg.status === 204, (unreg.status === 200 || unreg.status === 204) ? undefined : errorDetail(unreg));

console.log(failed ? '\n結果: NG あり' : '\n結果: すべて OK');
process.exit(failed ? 1 : 0);
