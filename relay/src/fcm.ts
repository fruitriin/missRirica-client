// FCM HTTP v1 への送信。service account の JSON 鍵（wrangler secret: FCM_SERVICE_ACCOUNT）で
// OAuth2 アクセストークンを取り、/v1/projects/{id}/messages:send に投げる。

export interface ServiceAccount {
	project_id: string;
	client_email: string;
	private_key: string;
	token_uri: string;
}

function b64url(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function pemToPkcs8(pem: string): Uint8Array {
	const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
	const bin = atob(body);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

let cachedToken: { token: string; expiresAt: number } | null = null;

export async function getAccessToken(sa: ServiceAccount): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	if (cachedToken != null && cachedToken.expiresAt - 60 > now) return cachedToken.token;

	const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
	const claims = b64url(new TextEncoder().encode(JSON.stringify({
		iss: sa.client_email,
		scope: 'https://www.googleapis.com/auth/firebase.messaging',
		aud: sa.token_uri,
		iat: now,
		exp: now + 3600,
	})));
	const signingInput = `${header}.${claims}`;

	const key = await crypto.subtle.importKey(
		'pkcs8', pemToPkcs8(sa.private_key) as BufferSource,
		{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'],
	);
	const signature = new Uint8Array(
		await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput)),
	);
	const jwt = `${signingInput}.${b64url(signature)}`;

	const res = await fetch(sa.token_uri, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			assertion: jwt,
		}),
	});
	if (!res.ok) throw new Error(`token endpoint returned ${res.status}: ${await res.text()}`);
	const json = await res.json<{ access_token: string; expires_in: number }>();
	cachedToken = { token: json.access_token, expiresAt: now + json.expires_in };
	return json.access_token;
}

export interface FcmSendResult {
	ok: boolean;
	/** トークン失効（アプリ削除等）。購読を掃除すべき状態 */
	unregistered: boolean;
	detail?: string;
}

/**
 * Misskey の通知ペイロード（復号済み JSON 文字列）を FCM に送る。
 * フェーズ1では data メッセージ + 仮の notification（フェーズ3で整形する）。
 */
export async function sendToFcm(sa: ServiceAccount, fcmToken: string, payloadJson: string): Promise<FcmSendResult> {
	const accessToken = await getAccessToken(sa);

	let summary = '新しい通知';
	try {
		const parsed = JSON.parse(payloadJson);
		if (typeof parsed?.type === 'string') summary = `通知: ${parsed.type}`;
	} catch { /* JSON でないペイロードはそのまま流す */ }

	const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
		body: JSON.stringify({
			message: {
				token: fcmToken,
				notification: { title: 'MissRirica', body: summary },
				data: { payload: payloadJson },
				android: { priority: 'HIGH' },
				apns: { headers: { 'apns-priority': '10' } },
			},
		}),
	});

	if (res.ok) return { ok: true, unregistered: false };
	const text = await res.text();
	// UNREGISTERED（トークン失効）/ 対象なしは購読の掃除対象
	const unregistered = res.status === 404 || text.includes('UNREGISTERED');
	return { ok: false, unregistered, detail: `${res.status}: ${text.slice(0, 500)}` };
}
