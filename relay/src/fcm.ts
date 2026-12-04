// FCM HTTP v1 への送信。service account の JSON 鍵（wrangler secret: FCM_SERVICE_ACCOUNT）で
// OAuth2 アクセストークンを取り、/v1/projects/{id}/messages:send に投げる。

import { DEFAULT_STYLE, selfLabel, serverLabel, stripEmojiCodes } from './style';
import type { NotificationStyle } from './style';
import { extractReceiverId, resolveOpenPath } from './open';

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

/**
 * Misskey の通知ペイロードから端末通知のタイトル・本文を組み立てる。
 * style（Plan 0011 項目6）の玉突き対応表:
 * - title='user': タイトル=whoPhrase、本文は detail='full' のときだけ noteText
 * - title='server'/'app': タイトル=サーバー名/アプリ名、whoPhrase が本文側へ移る。
 *   detail='full' で「whoPhrase: noteText」、'name' で whoPhrase、'none' で定型文のみ
 */
export function buildNotification(payloadJson: string, styleInput?: NotificationStyle): { title: string; body: string } {
	const s: NotificationStyle = { ...DEFAULT_STYLE, ...(styleInput ?? {}) };
	const server = serverLabel(s);
	const plainTitle = s.title === 'server' ? (server ?? 'MissRirica')
		// 自分の名前とサーバー名を併記（どちらかが無ければある方だけ）
		: s.title === 'self' || s.title === 'serverSelf'
			? (selfLabel(s.accountName, server, s.title === 'serverSelf') ?? 'MissRirica')
		: 'MissRirica';
	const fallback = { title: plainTitle, body: '新しい通知' };
	try {
		const parsed = JSON.parse(payloadJson);
		if (parsed?.type !== 'notification' || parsed.body == null) return fallback;
		const n = parsed.body;
		let who: string = n.user?.name ?? (n.user?.username != null ? `@${n.user.username}` : '誰か');
		if (s.stripName) {
			who = stripEmojiCodes(who) || (n.user?.username != null ? `@${n.user.username}` : '誰か');
		}
		// CW（内容注意）付きノートは本文を通知に出さず、CW の注記だけを使う
		const rawText: string = n.note?.cw != null ? String(n.note.cw) : (n.note?.text ?? '');
		// 添付ファイルは件数を📎で添える（本文が無いノートでも何が届いたか分かるように）。
		// 120 字の切り詰めで印が消えないよう、切ったあとに付ける
		const fileCount = Array.isArray(n.note?.files) ? n.note.files.length
			: Array.isArray(n.note?.fileIds) ? n.note.fileIds.length : 0;
		// Misskey は push の本文を getNoteSummary に置き換え、末尾に「 (📎n)」を付けて送ってくる。
		// こちらで付け直す印と二重にならないよう、元の印は外してから切り詰める
		const textBody = String(rawText).replace(/\s*\(📎\d+\)\s*$/u, '');
		const truncated = Array.from(textBody).slice(0, 120).join('');
		const fileMark = fileCount > 0 ? `📎${fileCount}` : '';
		const noteText: string = truncated !== '' && fileMark !== '' ? `${truncated} ${fileMark}`
			: truncated !== '' ? truncated
			: fileCount > 0 ? `📎 ファイル ${fileCount} 件` : '';
		// リアクションの `:code:` 形式は stripName のとき伏せる（Unicode 絵文字は残す）
		let reaction = typeof n.reaction === 'string' ? n.reaction : '';
		if (s.stripName && /^:.*:$/.test(reaction)) reaction = '';

		let whoPhrase: string;
		let noteless = false; // follow 系: 本文に出す noteText が元々ない種別
		switch (n.type) {
			case 'mention': whoPhrase = `${who}からのメンション`; break;
			case 'reply': whoPhrase = `${who}からの返信`; break;
			case 'quote': whoPhrase = `${who}が引用しました`; break;
			case 'renote': whoPhrase = `${who}がリノートしました`; break;
			case 'reaction': whoPhrase = `${who}からのリアクション ${reaction}`.trim(); break;
			case 'follow': whoPhrase = `${who}にフォローされました`; noteless = true; break;
			case 'receiveFollowRequest': whoPhrase = `${who}からフォローリクエスト`; noteless = true; break;
			case 'followRequestAccepted': whoPhrase = `${who}がフォローを承認しました`; noteless = true; break;
			default:
				// 未知種別は名前を含む文面を作れないので、detail だけ尊重して種別を出す
				return {
					title: plainTitle,
					body: s.detail === 'none' ? '新しい通知' : `通知: ${String(n.type ?? '不明')}`,
				};
		}

		const text = noteless ? '' : noteText;
		if (s.title === 'user') {
			const needsBody = n.type === 'mention' || n.type === 'reply' || n.type === 'quote';
			return {
				title: whoPhrase,
				body: s.detail === 'full' ? (text || (needsBody ? '（本文なし）' : '')) : '',
			};
		}
		const body =
			s.detail === 'full' ? (text !== '' ? `${whoPhrase}: ${text}` : whoPhrase)
			: s.detail === 'name' ? whoPhrase
			: s.title === 'app' ? '新しい通知があります' : '新しい通知';
		return { title: plainTitle, body };
	} catch { /* JSON でないペイロードは既定文言のまま */ }
	return fallback;
}

/** iOS の通知サービス拡張（NSE）が通信通知（送り主のアバターをアイコン位置に出す）に使う送り主の情報 */
export interface NotificationSender {
	id: string;
	name: string;
	avatarUrl?: string;
}

/** 通知ペイロードから送り主を取り出す（無ければ null）。アバターは https のみ */
export function extractSender(payloadJson: string): NotificationSender | null {
	try {
		const parsed = JSON.parse(payloadJson);
		const user = parsed?.body?.user;
		if (user == null || typeof user.id !== 'string') return null;
		const name = typeof user.name === 'string' && user.name !== '' ? user.name
			: typeof user.username === 'string' ? `@${user.username}` : '';
		if (name === '') return null;
		const sender: NotificationSender = { id: user.id, name };
		if (typeof user.avatarUrl === 'string' && user.avatarUrl.startsWith('https://')) sender.avatarUrl = user.avatarUrl;
		return sender;
	} catch {
		return null;
	}
}

/** どの購読（＝どのアカウント）宛ての通知か。タップしたときにシェルがアカウントを特定するのに使う */
export interface NotificationRouting {
	subscriptionId: string;
	instanceUrl: string;
}

/**
 * 通知タップ用の data（ririca_sub・ririca_account・ririca_open）を組み立てる。
 * - ririca_sub: 購読 id（シェルの台帳 entry.push.id と突き合わせる）
 * - ririca_account: 台帳 entry の id と同じ形「<instanceUrl>#<受け取ったユーザーの id>」。
 *   購読を作り直したあと（id が変わる）に、前の購読宛てで届いていた通知を開くときの予備
 * - ririca_open: 開く先のパス（open.ts。PWA の notificationclick と同じ規則）
 * 本文は載せない（id・種類・ユーザー名だけ。APNs の 4KB に収めるため）
 */
export function buildRoutingData(payloadJson: string, routing?: NotificationRouting | null): Record<string, string> {
	const data: Record<string, string> = {};
	if (routing != null) {
		data.ririca_sub = routing.subscriptionId;
		const receiverId = extractReceiverId(payloadJson);
		if (receiverId != null) data.ririca_account = `${routing.instanceUrl}#${receiverId}`;
	}
	const openPath = resolveOpenPath(payloadJson);
	if (openPath != null) data.ririca_open = openPath;
	return data;
}

// data.payload に生のペイロードを載せる上限。APNs は通知全体（aps のタイトル・本文、ririca_* の
// 画像 URL・送り主・開く先、FCM 自身のキー）で 4KB までで、data の値は JSON 文字列の中に
// エスケープされて入る（" や改行が 2 バイトになる）。エスケープ後の大きさで測り、残りに
// 1.5KB ほど空けておく。超えたら要約に落とす（開く先・アカウントは ririca_* が持つので
// タップの動作には影響しない）
const PAYLOAD_DATA_BUDGET = 2500;

export function buildDataPayload(payloadJson: string): string {
	if (new TextEncoder().encode(JSON.stringify(payloadJson)).length <= PAYLOAD_DATA_BUDGET) return payloadJson;
	let summary: Record<string, string> = { truncated: '1' };
	try {
		const parsed = JSON.parse(payloadJson);
		summary = { truncated: '1', type: String(parsed?.body?.type ?? parsed?.type ?? '') };
		if (typeof parsed?.userId === 'string') summary.userId = parsed.userId;
	} catch { /* 生ペイロードが JSON でない場合は truncated のみ */ }
	return JSON.stringify(summary);
}

export interface FcmSendResult {
	ok: boolean;
	/** トークン失効（アプリ削除等）。購読を掃除すべき状態 */
	unregistered: boolean;
	detail?: string;
}

/**
 * APNs の設定。iOS は aps.sound が無いと無音で表示するだけなので、既定の通知音を鳴らす（2026-12-04 オーナー決定。
 * Android は既定のチャンネルの音で鳴る）。画像や送り主があれば NSE を通すため mutable-content も立てる
 */
export function buildApnsConfig(imageUrl?: string | null, sender?: NotificationSender | null): Record<string, unknown> {
	return {
		headers: { 'apns-priority': '10' },
		payload: {
			aps: {
				sound: 'default',
				...(imageUrl != null || sender != null ? { 'mutable-content': 1 } : {}),
			},
		},
		...(imageUrl != null ? { fcm_options: { image: imageUrl } } : {}),
	};
}

/**
 * Misskey の通知ペイロード（復号済み JSON 文字列）を FCM に送る。
 * data に生ペイロードとタップ用の ririca_*（buildRoutingData）を載せ、notification には
 * buildNotification で整形したタイトル・本文を付ける。タップするとアプリが起動し、
 * シェルが data からアカウントと開く先を決める。
 * imageUrl があれば通知画像に設定する（Android はそのまま表示。iOS は
 * mutable-content を立てるので、NSE を追加すれば添付画像として表示できる）。
 */
export async function sendToFcm(sa: ServiceAccount, fcmToken: string, payloadJson: string, imageUrl?: string | null, style?: NotificationStyle, sender?: NotificationSender | null, routing?: NotificationRouting | null): Promise<FcmSendResult> {
	const accessToken = await getAccessToken(sa);
	const { title, body } = buildNotification(payloadJson, style);

	// FCM のメッセージ上限（4KB）を超えないよう、大きいペイロードは data を要約に落とす
	// （通知表示は notification 側で成立し、タップの開く先は ririca_open が持つ）
	const dataPayload = buildDataPayload(payloadJson);

	const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
		body: JSON.stringify({
			message: {
				token: fcmToken,
				notification: imageUrl != null ? { title, body, image: imageUrl } : { title, body },
				// ririca_* は iOS の NSE 用（APNs ペイロードの最上位キーとして届く）。
				// sender があれば通信通知（アイコン位置に送り主のアバター）、image は添付画像
				data: {
					payload: dataPayload,
					// 通知タップで受け取ったアカウントに切り替えて該当の画面を開くための値（シェルが読む）
					...buildRoutingData(payloadJson, routing),
					...(imageUrl != null ? { ririca_image: imageUrl } : {}),
					...(sender != null ? {
						ririca_sender_id: sender.id,
						ririca_sender_name: sender.name,
						...(sender.avatarUrl != null ? { ririca_sender_avatar: sender.avatarUrl } : {}),
					} : {}),
				},
				android: { priority: 'HIGH' },
				apns: buildApnsConfig(imageUrl, sender),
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
