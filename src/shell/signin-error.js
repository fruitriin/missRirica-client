// パスワードログイン（/api/signin-flow）の失敗を、人が読める文言にする（2026-12-04）。
// 画面に依存しない部分だけをここに置き、node --test で確かめる（test/shell/signin-error.test.mjs）。
//
// signin-flow の失敗の形は 2 通りある（misskey/packages/backend/src/server/api/SigninApiService.ts）:
//   - 自前の失敗: `{ error: { id } }`（パスワード違い・ユーザーがいない・凍結など。message は無い）。
//     回数制限（429）だけは `{ error: { message, code: 'TOO_MANY_AUTHENTICATION_FAILURES', id } }`
//   - captcha の失敗: FastifyReplyError(400, err) が Fastify の既定の形になり、文言は最上位の message に入る。
//     `{ statusCode: 400, error: 'Bad Request', message: 'CaptchaError: turnstile-failed: no response provided' }`
//     （error が文字列になる点に注意。古い版は message が 'turnstile-failed: …' のように CaptchaError を含まない）
//
// captcha を見るのは「2 段階認証を使っていないアカウント」のパスワード送信だけ（twoFactorEnabled が
// false のとき。hcaptcha・mcaptcha・recaptcha・turnstile・testcaptcha のうち有効なものを順に検証する）。
// 2 段階認証を設定したアカウントは captcha を求められず、確認コードの流れに入る。

const ID_WRONG_PASSWORD = '932c904e-9460-45b7-9ce6-7ed33be7eb2c';
const ID_WRONG_TOTP = 'cdf1235b-ac71-46d4-a3a6-84ccce48df6f';
const ID_NO_SUCH_USER = '6cc579cc-885d-43d8-95c2-b8c7fc963280';
const ID_SUSPENDED = 'e03a5f46-d309-4865-9b69-56282d94e1eb';
const ID_RATE_LIMIT = '22d05606-fbcf-421a-a2db-b32610dcfd1b';
// 古い /api/signin（Misskey 2024.9 まで・Calckey 系の Cluckey）だけが返すもの
const ID_TWO_FACTOR_NO_KEY = 'f27fd449-9af4-4841-9249-1f989b9fa4a4'; // 2 段階認証が有効で確認コードが無く、セキュリティキーも無い（Cluckey）
const ID_USAGE_PAUSED = 'c9a4e2b1-7f3d-4a2e-9e1c-0d5b8a4e6f2a'; // 利用を一時停止している（Cluckey）
const ID_DELETED = 'b8f1a6c2-3d47-4e59-9a0b-2c7e5d4f8a13'; // 削除したアカウント（Cluckey）

// captcha の失敗の文言の手がかり（CaptchaError、または各 captcha の名前）
const CAPTCHA_RE = /captcha|turnstile/i;

/** 応答の最上位の message と error.message（error が文字列ならそれも）を集める */
export function signinErrorMessages(json) {
	if (json == null || typeof json !== 'object') return [];
	const messages = [];
	if (typeof json.message === 'string') messages.push(json.message);
	if (typeof json.error === 'string') messages.push(json.error);
	if (json.error != null && typeof json.error === 'object') {
		if (typeof json.error.message === 'string') messages.push(json.error.message);
		if (typeof json.error.code === 'string') messages.push(json.error.code);
	}
	return messages;
}

/** captcha に引っかかった失敗か */
export function isCaptchaFailure(status, json) {
	if (status !== 400 && status !== 403) return false;
	return signinErrorMessages(json).some((m) => CAPTCHA_RE.test(m));
}

/** 文言に出すサーバーの詳しい理由（最上位の message → error.message の順。無ければ null） */
function detailOf(json) {
	const message = signinErrorMessages(json).find((m) => m !== 'Bad Request' && m.trim() !== '');
	return message == null ? null : message.trim();
}

/**
 * signin-flow の失敗を言葉にする。戻り値の kind:
 *   'captcha' / 'rate-limit' / 'wrong-password' / 'wrong-code' / 'no-user' / 'suspended' / 'server' / 'other'
 * message は画面に出す文言（captcha のときは案内の本文。ボタンは画面の側で組む）。
 * otpSent は確認コードを送ったか（パスワード違いの文言を分ける。古い版や io は確認コードの誤りも
 * パスワード違いと同じ id を返す）
 */
export function describeSigninFailure({ status, json, otpSent = false }) {
	const errorId = json?.error?.id;
	const code = json?.error?.code;
	if (status === 429 || code === 'TOO_MANY_AUTHENTICATION_FAILURES' || errorId === ID_RATE_LIMIT) {
		return {
			kind: 'rate-limit',
			message: 'ログインの試行が続いたため、サーバーが一時的に受け付けを止めています。しばらく待ってからもう一度お試しください。'
				+ '（Misskey は同じ回線からのログインを 1 時間に 10 回まで受け付けます。うまくいったログインも数えます）',
		};
	}
	if (isCaptchaFailure(status, json)) {
		return { kind: 'captcha', message: CAPTCHA_GUIDE.lead };
	}
	if (errorId === ID_WRONG_TOTP) {
		return { kind: 'wrong-code', message: '確認コードが正しくありません。認証アプリに表示されている最新のコードを入力してください。' };
	}
	if (errorId === ID_WRONG_PASSWORD) {
		return {
			kind: 'wrong-password',
			message: otpSent
				? 'パスワードか確認コードが正しくありません。確認コードは認証アプリに表示されている最新のものを入力してください。'
				: 'ユーザー名かパスワードが正しくありません。',
		};
	}
	if (errorId === ID_NO_SUCH_USER || status === 404) {
		return { kind: 'no-user', message: 'このサーバーにそのユーザー名のアカウントが見つかりません。' };
	}
	if (errorId === ID_SUSPENDED) {
		return { kind: 'suspended', message: 'このアカウントは凍結されているため、ログインできません。' };
	}
	if (errorId === ID_USAGE_PAUSED) {
		return { kind: 'suspended', message: 'このアカウントは利用を一時停止しているため、ログインできません。サーバーの Web サイトで再開してください。' };
	}
	if (errorId === ID_DELETED) {
		return { kind: 'suspended', message: 'このアカウントは削除されているため、ログインできません。' };
	}
	const detail = detailOf(json);
	if (typeof status === 'number' && status >= 500) {
		return {
			kind: 'server',
			message: `サーバーでエラーが起きました（HTTP ${status}）。しばらく待ってからもう一度お試しください。${detail != null ? `（${detail}）` : ''}`,
		};
	}
	if (status === 403) {
		return { kind: 'other', message: `ログインできませんでした（HTTP 403）。${detail ?? 'サーバーにログインを断られました。'}` };
	}
	return { kind: 'other', message: `ログインに失敗しました（HTTP ${status}）。${detail ?? ''}`.trim() };
}

/** captcha に引っかかったときの案内（画面の案内と、よくある質問で同じ文言を使う） */
export const CAPTCHA_GUIDE = Object.freeze({
	lead: 'このサーバーは、ログインのときに captcha（ロボットでないことの確認）を求めています。MissRirica ではパスワードでのログインに captcha を使えないため、次のどちらかでログインしてください。',
	twoFactorLabel: '2 段階認証を設定する',
	twoFactorNote: 'サーバーの Web サイトで 2 段階認証（認証アプリ）を設定すると、パスワードと確認コードでログインできます（通知も使えます）。',
	miauthLabel: 'ブラウザで承認してログイン（MiAuth）',
	miauthNote: 'この方法ではプッシュ通知を受け取れません。',
	// captcha が有効なサーバーで、確認コードの欄を最初から出すときの注記（launcher.js の setCaptchaOtpMode）
	previewNote: 'MissRirica を使ってこのサーバーにパスワードログインできるのは、2 段階認証を設定したアカウントだけです。確認コードも一緒に入力してください',
});

/** 2 段階認証を設定する画面（サーバーの設定 → セキュリティ）の URL */
export function securitySettingsUrl(instanceUrl) {
	return new URL('/settings/security', instanceUrl).href;
}

/**
 * サーバーに /api/signin-flow が無いか（2026-12-20、Plan 0018）。
 * signin-flow は Misskey 2024.10.0 で入った。それより前の Misskey と Calckey 系（Cluckey〔mkkey.net〕など）は
 * 古い /api/signin だけを持ち、signin-flow には 404 を返す（mkkey.net は本文が JSON でない "Not Found"）。
 * signin-flow の「ユーザーがいない」も 404 だが、こちらは error.id を持つので見分けられる
 */
export function isSigninFlowMissing(status, json) {
	if (status !== 404) return false;
	const id = json?.error != null && typeof json.error === 'object' ? json.error.id : null;
	return typeof id !== 'string' || id === '';
}

/**
 * 古い /api/signin の応答を読む（2026-12-20、Plan 0018）。戻り値の kind:
 *   'ok'        … token にアクセストークン（応答の i）
 *   'need-code' … 2 段階認証の確認コードが要る。古い /api/signin は確認コードが無いと、セキュリティキーの
 *                 チャレンジ（200、i なし）か、キーが無い印（403 f27fd449）を返す。アプリはセキュリティキーを使えないので、
 *                 確認コードを打ってもらって送り直す
 *   'failure'   … それ以外。failure に describeSigninFailure の結果
 * 古い /api/signin は captcha を確かめない（signin の captcha も Misskey 2024.10.0 から）
 */
export function interpretLegacySignin({ status, json, otpSent = false }) {
	if (status === 200 && json != null && typeof json === 'object') {
		if (typeof json.i === 'string' && json.i !== '') return { kind: 'ok', token: json.i };
		if (!otpSent) return { kind: 'need-code' };
	}
	if (!otpSent && json?.error?.id === ID_TWO_FACTOR_NO_KEY) return { kind: 'need-code' };
	return { kind: 'failure', failure: describeSigninFailure({ status, json, otpSent }) };
}
