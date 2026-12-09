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

const te = new TextEncoder();

export interface TokenCache {
	get(key: string): Promise<string | null>;
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
	delete?(key: string): Promise<void>;
}

const KV_TOKEN_KEY = 'fcm:oauth-token';

let cachedToken: { token: string; expiresAt: number } | null = null;
let inflightToken: Promise<string> | null = null;
let cachedSigningKey: { pem: string; key: CryptoKey } | null = null;

export function invalidateTokenCache(): void {
	cachedToken = null;
}

async function importSigningKey(pem: string): Promise<CryptoKey> {
	if (cachedSigningKey != null && cachedSigningKey.pem === pem) return cachedSigningKey.key;
	const key = await crypto.subtle.importKey(
		'pkcs8', pemToPkcs8(pem) as BufferSource,
		{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'],
	);
	cachedSigningKey = { pem, key };
	return key;
}

export async function getAccessToken(sa: ServiceAccount, tokenCache?: TokenCache, waitUntil?: (p: Promise<unknown>) => void): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	if (cachedToken != null && cachedToken.expiresAt - 60 > now) return cachedToken.token;
	// 同時リクエストでの二重取得を防ぐ
	if (inflightToken != null) return inflightToken;
	inflightToken = (async () => {
		if (tokenCache != null) {
			try {
				const raw = await tokenCache.get(KV_TOKEN_KEY);
				if (raw != null) {
					const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
					if (typeof parsed.token === 'string' && typeof parsed.expiresAt === 'number' && parsed.expiresAt - 60 > now) {
						cachedToken = { token: parsed.token, expiresAt: parsed.expiresAt };
						return parsed.token;
					}
				}
			} catch { /* KV キャッシュ読み出し失敗時は OAuth へフォールバック */ }
		}
		return fetchAccessToken(sa, now, tokenCache, waitUntil);
	})().finally(() => { inflightToken = null; });
	return inflightToken;
}

async function fetchAccessToken(
	sa: ServiceAccount,
	now: number,
	tokenCache?: TokenCache,
	waitUntil?: (p: Promise<unknown>) => void,
): Promise<string> {
	const header = b64url(te.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
	const claims = b64url(te.encode(JSON.stringify({
		iss: sa.client_email,
		scope: 'https://www.googleapis.com/auth/firebase.messaging',
		aud: sa.token_uri,
		iat: now,
		exp: now + 3600,
	})));
	const signingInput = `${header}.${claims}`;

	const key = await importSigningKey(sa.private_key);
	const signature = new Uint8Array(
		await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(signingInput)),
	);
	const jwt = `${signingInput}.${b64url(signature)}`;

	const res = await fetch(sa.token_uri, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			assertion: jwt,
		}),
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) throw new Error(`token endpoint returned ${res.status}: ${await res.text()}`);
	const json = await res.json<{ access_token: string; expires_in: number }>();
	const expiresAt = now + json.expires_in;
	cachedToken = { token: json.access_token, expiresAt };
	if (tokenCache != null && json.expires_in > 120) {
		const ttl = Math.max(60, json.expires_in - 60);
		const putP = tokenCache.put(KV_TOKEN_KEY, JSON.stringify(cachedToken), { expirationTtl: ttl }).catch(() => {});
		if (waitUntil != null) waitUntil(putP);
		else await putP;
	}
	return json.access_token;
}

/** 相手の表示名（無ければ @username）。stripName ならカスタム絵文字コードを外し、空になれば @username */
function displayNameOf(user: { name?: unknown; username?: unknown } | null | undefined, stripName: boolean): string {
	const handle = typeof user?.username === 'string' && user.username !== '' ? `@${user.username}` : '誰か';
	let who: string = typeof user?.name === 'string' && user.name.trim() !== '' ? user.name : handle;
	if (stripName) who = stripEmojiCodes(who) || handle;
	return who;
}

/**
 * 本文を通知用に整える: 120 字で切り、添付ファイルの件数を📎で添える
 * （本文が無くても何が届いたか分かるように。切り詰めで印が消えないよう、切ったあとに付ける）。
 * dropSummaryMark: Misskey はノートの push の本文を getNoteSummary に置き換え、末尾に「 (📎n)」を
 * 付けて送ってくる。こちらで付け直す印と二重にならないよう、元の印は外してから切り詰める
 */
function summarizeText(rawText: unknown, fileCount: number, dropSummaryMark: boolean): string {
	let textBody = rawText == null ? '' : String(rawText);
	if (dropSummaryMark) textBody = textBody.replace(/\s*\(📎\d+\)\s*$/u, '');
	const truncated = Array.from(textBody).slice(0, 120).join('');
	const fileMark = fileCount > 0 ? `📎${fileCount}` : '';
	return truncated !== '' && fileMark !== '' ? `${truncated} ${fileMark}`
		: truncated !== '' ? truncated
		: fileCount > 0 ? `📎 ファイル ${fileCount} 件` : '';
}

/** ノートの本文（CW 付きなら CW の注記だけ）と添付の件数から通知用の本文を作る */
function noteSummary(note: { cw?: unknown; text?: unknown; files?: unknown; fileIds?: unknown } | null | undefined): string {
	// CW（内容注意）付きノートは本文を通知に出さず、CW の注記だけを使う
	const rawText = note?.cw != null ? note.cw : (note?.text ?? '');
	const fileCount = Array.isArray(note?.files) ? note.files.length
		: Array.isArray(note?.fileIds) ? note.fileIds.length : 0;
	return summarizeText(rawText, fileCount, true);
}

/** ルーム名・アンテナ名など、文面に添える短い名前（長すぎる名前は 32 字で切る） */
function shortName(name: unknown, stripName: boolean): string {
	if (typeof name !== 'string') return '';
	const v = stripName ? stripEmojiCodes(name) : name.trim();
	return Array.from(v).slice(0, 32).join('');
}

/**
 * 通知の「誰が何をした」（whoPhrase）と本文（text）。
 * needsBody: title='user' + detail='full' で本文が空のとき「（本文なし）」を出す種別
 * （本文が主役の種別。出さないとタイトルだけの通知になり、何も無いのか伏せたのか分からない）
 */
interface Phrase { whoPhrase: string; text: string; needsBody: boolean }

/** type='notification'（Misskey の通知）。未知の種別は null */
function notificationPhrase(n: Record<string, any>, s: NotificationStyle): Phrase | null {
	const who = displayNameOf(n.user, s.stripName);
	// リアクションの `:code:` 形式は stripName のとき伏せる（Unicode 絵文字は残す）
	let reaction = typeof n.reaction === 'string' ? n.reaction : '';
	if (s.stripName && /^:.*:$/.test(reaction)) reaction = '';
	const text = noteSummary(n.note);
	const needsBody = n.type === 'mention' || n.type === 'reply' || n.type === 'quote';
	switch (n.type) {
		case 'mention': return { whoPhrase: `${who}からのメンション`, text, needsBody };
		case 'reply': return { whoPhrase: `${who}からの返信`, text, needsBody };
		case 'quote': return { whoPhrase: `${who}が引用しました`, text, needsBody };
		case 'renote': return { whoPhrase: `${who}がリノートしました`, text, needsBody };
		case 'reaction': return { whoPhrase: `${who}からのリアクション ${reaction}`.trim(), text, needsBody };
		// follow 系: 本文に出すノートが元々ない種別
		case 'follow': return { whoPhrase: `${who}にフォローされました`, text: '', needsBody };
		case 'receiveFollowRequest': return { whoPhrase: `${who}からフォローリクエスト`, text: '', needsBody };
		case 'followRequestAccepted': return { whoPhrase: `${who}がフォローを承認しました`, text: '', needsBody };
		default: return null;
	}
}

/**
 * type='newChatMessage'（チャット。Misskey は未読が 3 秒続くと送る）。
 * 1 対 1 は「相手からのチャット」、ルームは「相手からのチャット（ルーム名）」。
 * 本文が無くファイルだけのメッセージは「📎 ファイル 1 件」（本家 PWA は本文が null と出る）
 */
function chatPhrase(c: Record<string, any>, s: NotificationStyle): Phrase {
	const who = displayNameOf(c.fromUser, s.stripName);
	const isRoom = c.toRoomId != null || c.toRoom != null;
	const room = isRoom ? (shortName(c.toRoom?.name, s.stripName) || 'ルーム') : '';
	const fileCount = c.file != null || c.fileId != null ? 1 : 0;
	return {
		whoPhrase: isRoom ? `${who}からのチャット（${room}）` : `${who}からのチャット`,
		text: summarizeText(c.text, fileCount, false),
		needsBody: true,
	};
}

/** type='unreadAntennaNote'（アンテナに入ったノート）。「相手のノート（アンテナ アンテナ名）」 */
function antennaPhrase(a: Record<string, any>, s: NotificationStyle): Phrase {
	const who = displayNameOf(a.note?.user, s.stripName);
	const name = shortName(a.antenna?.name, s.stripName);
	return {
		whoPhrase: name !== '' ? `${who}のノート（アンテナ ${name}）` : `${who}のノート（アンテナ）`,
		text: noteSummary(a.note),
		needsBody: true,
	};
}

/**
 * Misskey の push ペイロードから端末通知のタイトル・本文を組み立てる。
 * 通知（notification）・チャット（newChatMessage）・アンテナ（unreadAntennaNote）を扱い、
 * それ以外は既定文言にする。style（Plan 0011 項目6）の玉突き対応表はどの種類でも同じ:
 * - title='user': タイトル=whoPhrase、本文は detail='full' のときだけ text
 * - title='server'/'self'/'serverSelf'/'app': タイトル=サーバー名など、whoPhrase が本文側へ移る。
 *   detail='full' で「whoPhrase: text」、'name' で whoPhrase、'none' で定型文のみ
 */
export function buildNotification(payloadJson: string, styleInput?: NotificationStyle, preParsed?: unknown): { title: string; body: string } {
	const s: NotificationStyle = { ...DEFAULT_STYLE, ...(styleInput ?? {}) };
	const server = serverLabel(s);
	const plainTitle = s.title === 'server' ? (server ?? 'MissRirica')
		// 自分の名前とサーバー名を併記（どちらかが無ければある方だけ）
		: s.title === 'self' || s.title === 'serverSelf'
			? (selfLabel(s.accountName, server, s.title === 'serverSelf') ?? 'MissRirica')
		: 'MissRirica';
	const fallback = { title: plainTitle, body: '新しい通知' };
	try {
		const parsed = preParsed !== undefined ? (preParsed as { type?: unknown; body?: Record<string, unknown> } | null) : JSON.parse(payloadJson);
		const b = parsed?.body;
		if (b == null || typeof b !== 'object') return fallback;
		let phrase: Phrase | null;
		switch (parsed.type) {
			case 'notification':
				phrase = notificationPhrase(b, s);
				if (phrase == null) {
					// 未知種別は名前を含む文面を作れないので、detail だけ尊重して種別を出す
					return {
						title: plainTitle,
						body: s.detail === 'none' ? '新しい通知' : `通知: ${String(b.type ?? '不明')}`,
					};
				}
				break;
			case 'newChatMessage': phrase = chatPhrase(b, s); break;
			case 'unreadAntennaNote': phrase = antennaPhrase(b, s); break;
			default: return fallback;
		}

		const { whoPhrase, text, needsBody } = phrase;
		if (s.title === 'user') {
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

/** 送り主のユーザー（通知は body.user、チャットは body.fromUser、アンテナは body.note.user） */
function senderUserOf(parsed: any): any {
	switch (parsed?.type) {
		case 'newChatMessage': return parsed.body?.fromUser;
		case 'unreadAntennaNote': return parsed.body?.note?.user;
		default: return parsed?.body?.user;
	}
}

/**
 * 通知のまとめ先（Android の notification.tag・iOS の thread-id）。本家 PWA の tag と同じ形:
 * チャットは相手（1 対 1）かルームごと、アンテナはアンテナごと。Android は同じ tag の通知を
 * 置き換える（PWA の renotify と同じく最新の 1 件が残る）。通常の通知は null（従来どおり 1 件ずつ）。
 * subscriptionId があれば先頭 8 字を前に付ける（同じ端末の複数アカウントに同じ相手からチャットが
 * 届いたとき、別のアカウントの通知を置き換えたり、束が混ざったりしないように）
 */
export function notificationGroupKey(payloadJson: string, subscriptionId?: string | null, preParsed?: unknown): string | null {
	const key = groupKeyOf(payloadJson, preParsed);
	if (key == null) return null;
	return subscriptionId != null && subscriptionId !== '' ? `${subscriptionId.slice(0, 8)}:${key}` : key;
}

function groupKeyOf(payloadJson: string, preParsed?: unknown): string | null {
	const safe = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
	try {
		const parsed = preParsed !== undefined ? (preParsed as { type?: unknown; body?: Record<string, unknown> } | null) : JSON.parse(payloadJson);
		const b = parsed?.body;
		if (b == null || typeof b !== 'object') return null;
		if (parsed?.type === 'newChatMessage') {
			if (b.toRoomId != null) {
				const room = safe(b.toRoomId);
				return room != null ? `chat:room:${room}` : null;
			}
			const from = safe(b.fromUserId);
			return from != null ? `chat:user:${from}` : null;
		}
		if (parsed?.type === 'unreadAntennaNote') {
			const antenna = safe((b.antenna as { id?: unknown } | undefined)?.id);
			return antenna != null ? `antenna:${antenna}` : null;
		}
	} catch { /* JSON でないペイロードはまとめない */ }
	return null;
}

/** iOS の通知サービス拡張（NSE）が通信通知（送り主のアバターをアイコン位置に出す）に使う送り主の情報 */
export interface NotificationSender {
	id: string;
	name: string;
	avatarUrl?: string;
}

/**
 * 通知ペイロードから送り主を取り出す（無ければ null）。アバターは https のみ。
 * チャットは送り主（fromUser）、アンテナはノートの投稿者
 */
export function extractSender(payloadJson: string, preParsed?: unknown): NotificationSender | null {
	try {
		const parsed = preParsed !== undefined ? preParsed : JSON.parse(payloadJson);
		const user = senderUserOf(parsed);
		if (user == null || typeof user.id !== 'string') return null;
		const name = typeof user.name === 'string' && user.name.trim() !== '' ? user.name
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
export function buildRoutingData(payloadJson: string, routing?: NotificationRouting | null, preParsed?: unknown): Record<string, string> {
	const data: Record<string, string> = {};
	if (routing != null) {
		data.ririca_sub = routing.subscriptionId;
		const receiverId = extractReceiverId(payloadJson, preParsed);
		if (receiverId != null) data.ririca_account = `${routing.instanceUrl}#${receiverId}`;
	}
	const openPath = resolveOpenPath(payloadJson, preParsed);
	if (openPath != null) data.ririca_open = openPath;
	return data;
}

// data.payload に生のペイロードを載せる上限。APNs は通知全体（aps のタイトル・本文、ririca_* の
// 画像 URL・送り主・開く先、FCM 自身のキー）で 4KB までで、data の値は JSON 文字列の中に
// エスケープされて入る（" や改行が 2 バイトになる）。エスケープ後の大きさで測り、残りに
// 1.5KB ほど空けておく。超えたら要約に落とす（開く先・アカウントは ririca_* が持つので
// タップの動作には影響しない）
const PAYLOAD_DATA_BUDGET = 2500;

export function buildDataPayload(payloadJson: string, preParsed?: unknown): string {
	if (te.encode(JSON.stringify(payloadJson)).length <= PAYLOAD_DATA_BUDGET) return payloadJson;
	let summary: Record<string, string> = { truncated: '1' };
	try {
		const parsed = preParsed !== undefined ? (preParsed as { type?: unknown; userId?: unknown; body?: { type?: unknown } } | null) : JSON.parse(payloadJson);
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
 * Android は既定のチャンネルの音で鳴る）。画像や送り主があれば NSE を通すため mutable-content も立てる。
 * threadId（notificationGroupKey）があれば thread-id で通知センターの束をチャットの相手・ルーム・アンテナごとにする
 * （iOS は束ねるだけで置き換えない）
 */
export function buildApnsConfig(imageUrl?: string | null, sender?: NotificationSender | null, threadId?: string | null): Record<string, unknown> {
	return {
		headers: { 'apns-priority': '10' },
		payload: {
			aps: {
				sound: 'default',
				...(imageUrl != null || sender != null ? { 'mutable-content': 1 } : {}),
				...(threadId != null ? { 'thread-id': threadId } : {}),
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
export interface SendToFcmOptions {
	parsed?: unknown;
	tokenCache?: TokenCache;
	waitUntil?: (p: Promise<unknown>) => void;
}

export async function sendToFcm(
	sa: ServiceAccount,
	fcmToken: string,
	payloadJson: string,
	imageUrl?: string | null,
	style?: NotificationStyle,
	sender?: NotificationSender | null,
	routing?: NotificationRouting | null,
	options?: SendToFcmOptions,
): Promise<FcmSendResult> {
	const preParsed = options?.parsed;
	const { title, body } = buildNotification(payloadJson, style, preParsed);
	// チャット・アンテナは相手・ルーム・アンテナごとにまとめる（Android は同じ tag の通知を置き換える）
	const groupKey = notificationGroupKey(payloadJson, routing?.subscriptionId, preParsed);
	const dataPayload = buildDataPayload(payloadJson, preParsed);
	const messageBody = JSON.stringify({
		message: {
			token: fcmToken,
			notification: imageUrl != null ? { title, body, image: imageUrl } : { title, body },
			// ririca_* は iOS の NSE 用（APNs ペイロードの最上位キーとして届く）。
			// sender があれば通信通知（アイコン位置に送り主のアバター）、image は添付画像
			data: {
				payload: dataPayload,
				// 通知タップで受け取ったアカウントに切り替えて該当の画面を開くための値（シェルが読む）
				...buildRoutingData(payloadJson, routing, preParsed),
				...(imageUrl != null ? { ririca_image: imageUrl } : {}),
				...(sender != null ? {
					ririca_sender_id: sender.id,
					ririca_sender_name: sender.name,
					...(sender.avatarUrl != null ? { ririca_sender_avatar: sender.avatarUrl } : {}),
				} : {}),
			},
			android: groupKey != null ? { priority: 'HIGH', notification: { tag: groupKey } } : { priority: 'HIGH' },
			apns: buildApnsConfig(imageUrl, sender, groupKey),
		},
	});

	const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
	const postFcm = async (accessToken: string) => fetch(endpoint, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
		body: messageBody,
		signal: AbortSignal.timeout(10_000),
	});

	let accessToken = await getAccessToken(sa, options?.tokenCache, options?.waitUntil);
	let res = await postFcm(accessToken);
	// 401 はトークン失効の可能性があるので、キャッシュを破棄して 1 回だけ再取得・再送する
	if (res.status === 401) {
		await res.body?.cancel();
		invalidateTokenCache();
		if (options?.tokenCache?.delete != null) await options.tokenCache.delete(KV_TOKEN_KEY).catch(() => {});
		accessToken = await getAccessToken(sa, options?.tokenCache, options?.waitUntil);
		res = await postFcm(accessToken);
	}

	if (res.ok) {
		await res.body?.cancel();
		return { ok: true, unregistered: false };
	}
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
