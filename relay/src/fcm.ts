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
let inflightToken: Promise<string> | null = null;

export function invalidateTokenCache(): void {
	cachedToken = null;
}

export async function getAccessToken(sa: ServiceAccount): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	if (cachedToken != null && cachedToken.expiresAt - 60 > now) return cachedToken.token;
	// 同時リクエストでの二重取得を防ぐ
	if (inflightToken != null) return inflightToken;
	inflightToken = fetchAccessToken(sa, now).finally(() => { inflightToken = null; });
	return inflightToken;
}

async function fetchAccessToken(sa: ServiceAccount, now: number): Promise<string> {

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

/** Misskey の通知ペイロードから端末通知のタイトル・本文を組み立てる（フェーズ3の最小整形） */
export function buildNotification(payloadJson: string): { title: string; body: string } {
	let title = 'MissRirica';
	let body = '新しい通知';
	try {
		const parsed = JSON.parse(payloadJson);
		if (parsed?.type !== 'notification' || parsed.body == null) return { title, body };
		const n = parsed.body;
		const who: string = n.user?.name ?? (n.user?.username != null ? `@${n.user.username}` : '誰か');
		// CW（内容注意）付きノートは本文を通知に出さず、CW の注記だけを使う
		const rawText: string = n.note?.cw != null ? String(n.note.cw) : (n.note?.text ?? '');
		const noteText: string = Array.from(String(rawText)).slice(0, 120).join('');
		switch (n.type) {
			case 'mention':
				title = `${who}さんからのメンション`;
				body = noteText || '（本文なし）';
				break;
			case 'reply':
				title = `${who}さんからの返信`;
				body = noteText || '（本文なし）';
				break;
			case 'quote':
				title = `${who}さんが引用しました`;
				body = noteText || '（本文なし）';
				break;
			case 'renote':
				title = `${who}さんがリノートしました`;
				body = noteText || '';
				break;
			case 'reaction':
				title = `${who}さんからのリアクション ${typeof n.reaction === 'string' ? n.reaction : ''}`.trim();
				body = noteText || '';
				break;
			case 'follow':
				title = `${who}さんにフォローされました`;
				body = '';
				break;
			case 'receiveFollowRequest':
				title = `${who}さんからフォローリクエスト`;
				body = '';
				break;
			case 'followRequestAccepted':
				title = `${who}さんがフォローを承認しました`;
				body = '';
				break;
			default:
				title = 'MissRirica';
				body = `通知: ${String(n.type ?? '不明')}`;
		}
	} catch { /* JSON でないペイロードは既定文言のまま */ }
	return { title, body };
}

export interface FcmSendResult {
	ok: boolean;
	/** トークン失効（アプリ削除等）。購読を掃除すべき状態 */
	unregistered: boolean;
	detail?: string;
}

/**
 * Misskey の通知ペイロード（復号済み JSON 文字列）を FCM に送る。
 * data に生ペイロードを載せ、notification には buildNotification で整形した
 * タイトル・本文を付ける（通知タップ時の起動は OS の既定動作に任せる）。
 * imageUrl があれば通知画像に設定する（Android はそのまま表示。iOS は
 * mutable-content を立てるので、NSE を追加すれば添付画像として表示できる）。
 */
export async function sendToFcm(sa: ServiceAccount, fcmToken: string, payloadJson: string, imageUrl?: string | null): Promise<FcmSendResult> {
	const accessToken = await getAccessToken(sa);
	const { title, body } = buildNotification(payloadJson);

	// FCM のメッセージ上限（4KB）を超えないよう、大きいペイロードは data を要約に落とす
	// （通知表示は notification 側で成立し、アプリ内処理は再取得で補える）
	let dataPayload = payloadJson;
	if (new TextEncoder().encode(payloadJson).length > 3500) {
		let summary: Record<string, string> = { truncated: '1' };
		try {
			const parsed = JSON.parse(payloadJson);
			summary = { truncated: '1', type: String(parsed?.body?.type ?? parsed?.type ?? '') };
		} catch { /* 生ペイロードが JSON でない場合は truncated のみ */ }
		dataPayload = JSON.stringify(summary);
	}

	const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
		body: JSON.stringify({
			message: {
				token: fcmToken,
				notification: imageUrl != null ? { title, body, image: imageUrl } : { title, body },
				data: { payload: dataPayload },
				android: { priority: 'HIGH' },
				apns: {
					headers: { 'apns-priority': '10' },
					...(imageUrl != null ? {
						payload: { aps: { 'mutable-content': 1 } },
						fcm_options: { image: imageUrl },
					} : {}),
				},
			},
		}),
	});

	if (res.ok) return { ok: true, unregistered: false };
	if (res.status === 401) invalidateTokenCache();
	const text = await res.text();
	// 掃除対象は「トークン失効」だけに絞る（設定ミス等の NOT_FOUND で購読を道連れにしない）
	let unregistered = false;
	try {
		const err = JSON.parse(text);
		const details: Array<{ errorCode?: string }> = err?.error?.details ?? [];
		unregistered = details.some((d) => d?.errorCode === 'UNREGISTERED')
			|| err?.error?.status === 'UNREGISTERED';
	} catch { /* JSON でないエラー本文は掃除対象にしない */ }
	return { ok: false, unregistered, detail: `${res.status}: ${text.slice(0, 500)}` };
}
