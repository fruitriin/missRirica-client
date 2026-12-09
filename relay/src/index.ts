// MissRirica push 中継（Cloudflare Workers）。
// Misskey の WebPush（暗号化）を購読別エンドポイントで受けて復号し、FCM HTTP v1 で配送する。
//
// 購読フロー:
//   1. シェルが POST /subscriptions {fcmToken, instanceUrl}
//   2. 応答の {endpoint, keys.p256dh, keys.auth} を Misskey の sw/register に登録
//   3. Misskey が endpoint（POST /push/:id）へ暗号化ペイロードを送る → 復号 → FCM
// 購読が消えた/失効したときは 410 を返し、Misskey 側の購読掃除に任せる。

import { decryptWebPush, generateSubscriptionKeys, b64urlDecode, MAX_PUSH_BODY_BYTES } from './webpush';
import { extractSender, sendToFcm, type ServiceAccount } from './fcm';
import { sanitizeFilters, shouldDeliver, type NotificationFilters } from './filter';
import { sanitizeStyle, type NotificationStyle } from './style';
import { resolveNotificationImage } from './emoji';

export interface Env {
	SUBS: KVNamespace;
	/** service account の JSON（wrangler secret put FCM_SERVICE_ACCOUNT）。未設定なら FCM 送信をスキップしてログのみ */
	FCM_SERVICE_ACCOUNT?: string;
	/** ローカル開発ホスト（http://localhost 等）を instanceUrl に許可するか（既定オフ。開発環境のみ 'true'） */
	ALLOW_LOCAL_DEV?: string;
}

const encoder = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function timingSafeEqual(a: string, b: string): boolean {
	const x = encoder.encode(a);
	const y = encoder.encode(b);
	let diff = x.length ^ y.length;
	for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
	return diff === 0;
}

function isPrivateOrReservedIpv4(host: string): boolean {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (m == null) return false;
	const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
	if (a > 255 || b > 255 || c > 255 || d > 255) return true;
	if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
	if (a === 169 && b === 254) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	return false;
}

/** 購読登録の instanceUrl を検証する（SSRF 対策: 本番では https かつ非プライベートホストのみ許可） */
export function isValidInstanceUrl(instanceUrl: string, allowLocalDev = false): boolean {
	let u: URL;
	try {
		u = new URL(instanceUrl);
	} catch {
		return false;
	}
	if (u.username !== '' || u.password !== '') return false;
	const host = u.hostname.toLowerCase();
	const isLocalDevHost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'
		|| host.endsWith('.localhost') || host.endsWith('.test') || host.endsWith('.orb.local');
	if (u.protocol === 'http:') return allowLocalDev && isLocalDevHost;
	if (u.protocol !== 'https:') return false;
	if (allowLocalDev) return true;
	if (isLocalDevHost || host.endsWith('.local') || host.endsWith('.internal')) return false;
	if (host.startsWith('[') || host.includes(':')) return false;
	if (isPrivateOrReservedIpv4(host)) return false;
	return true;
}

interface Subscription {
	fcmToken: string;
	instanceUrl: string;
	privateJwk: JsonWebKey;
	auth: string; // base64url
	deleteToken: string;
	createdAt: string;
	confirmed?: boolean;
	/** 通知フィルタ（Plan 0011）。なし = 全部通す（既存購読との後方互換） */
	filters?: NotificationFilters;
	/** 通知文面のスタイル（Plan 0011 項目6）。なし = 既定（相手の名前 + 本文） */
	style?: NotificationStyle;
}

// シェル（https://localhost / capacitor://localhost）からのクロスオリジン呼び出しを受けるための CORS。
// 購読 API は呼び出し元を限定できない（アプリの WebView オリジンのため）が、
// 操作には fcmToken・deleteToken の知識が必要で、公開して問題ない設計にしている
const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'POST, PATCH, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type, X-Delete-Token',
} as const;

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
	});

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		const parts = url.pathname.split('/').filter((p) => p !== '');

		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: CORS_HEADERS });
		}

		if (request.method === 'GET' && url.pathname === '/health') {
			return json(200, { ok: true });
		}

		if (request.method === 'POST' && url.pathname === '/subscriptions') {
			const body = await request.json<{ fcmToken?: string; instanceUrl?: string }>().catch(() => null);
			const fcmToken = body?.fcmToken;
			const instanceUrl = body?.instanceUrl;
			if (typeof fcmToken !== 'string' || fcmToken.length < 10 || fcmToken.length > 4096
				|| typeof instanceUrl !== 'string' || instanceUrl.length > 2048) {
				return json(400, { error: 'fcmToken and instanceUrl are required' });
			}
			if (!isValidInstanceUrl(instanceUrl, env.ALLOW_LOCAL_DEV === 'true')) {
				return json(400, { error: 'instanceUrl must be a valid public https URL' });
			}

			const keys = await generateSubscriptionKeys();
			const id = crypto.randomUUID();
			const deleteToken = crypto.randomUUID();
			const sub: Subscription = {
				fcmToken,
				instanceUrl,
				privateJwk: keys.privateJwk,
				auth: keys.auth,
				deleteToken,
				createdAt: new Date().toISOString(),
			};
			// Misskey に登録されないまま放置された購読が KV に溜まらないよう、
			// 作成時は 7 日の TTL 付き。初回の push 成功で TTL なしに昇格する（confirmed）
			await env.SUBS.put(`sub:${id}`, JSON.stringify(sub), { expirationTtl: 7 * 24 * 60 * 60 });
			return json(201, {
				id,
				endpoint: `${url.origin}/push/${id}`,
				keys: { p256dh: keys.p256dh, auth: keys.auth },
				deleteToken,
			});
		}

		// 通知フィルタの変更（Plan 0011）。認証は削除と同じ X-Delete-Token（購読作成者のみが知る）
		if (request.method === 'PATCH' && parts.length === 2 && parts[0] === 'subscriptions') {
			const id = parts[1];
			if (!UUID_RE.test(id)) return json(404, { error: 'not found' });
			const raw = await env.SUBS.get(`sub:${id}`);
			if (raw == null) return json(404, { error: 'not found' });
			const sub = JSON.parse(raw) as Subscription;
			const suppliedToken = request.headers.get('X-Delete-Token') ?? '';
			if (!timingSafeEqual(suppliedToken, sub.deleteToken)) {
				return json(403, { error: 'invalid delete token' });
			}
			const body = await request.json<{ filters?: unknown; style?: unknown }>().catch(() => null);
			if (body == null || (!('filters' in body) && !('style' in body))) {
				return json(400, { error: 'filters or style is required' });
			}
			const next: Subscription = { ...sub };
			if ('filters' in body) {
				const filters = sanitizeFilters(body.filters);
				if (filters == null) return json(400, { error: 'invalid filters' });
				next.filters = filters;
			}
			if ('style' in body) {
				const style = sanitizeStyle(body.style);
				if (style == null) return json(400, { error: 'invalid style' });
				next.style = style;
			}
			// 未確定（TTL 付き）の購読は TTL を維持したまま保存する（PATCH で TTL が外れると
			// Misskey 未登録の購読が KV に永久に残る）。put で TTL は作成時から数え直しになるが許容
			await env.SUBS.put(`sub:${id}`, JSON.stringify(next),
				sub.confirmed === true ? undefined : { expirationTtl: 7 * 24 * 60 * 60 });
			return json(200, { ok: true, filters: next.filters ?? null, style: next.style ?? null });
		}

		if (request.method === 'DELETE' && parts.length === 2 && parts[0] === 'subscriptions') {
			const id = parts[1];
			if (!UUID_RE.test(id)) return json(404, { error: 'not found' });
			const raw = await env.SUBS.get(`sub:${id}`);
			if (raw == null) return json(404, { error: 'not found' });
			const sub = JSON.parse(raw) as Subscription;
			const suppliedToken = request.headers.get('X-Delete-Token') ?? '';
			if (!timingSafeEqual(suppliedToken, sub.deleteToken)) {
				return json(403, { error: 'invalid delete token' });
			}
			await env.SUBS.delete(`sub:${id}`);
			return json(200, { ok: true });
		}

		if (request.method === 'POST' && parts.length === 2 && parts[0] === 'push') {
			const id = parts[1];
			if (!UUID_RE.test(id)) return new Response(null, { status: 410 });
			const contentLength = Number(request.headers.get('Content-Length'));
			if (Number.isFinite(contentLength) && contentLength > MAX_PUSH_BODY_BYTES) {
				return json(413, { error: 'payload too large' });
			}
			const raw = await env.SUBS.get(`sub:${id}`);
			// 消えた購読には 410 を返し、送信元（Misskey）の購読掃除に任せる
			if (raw == null) return new Response(null, { status: 410 });
			const sub = JSON.parse(raw) as Subscription;

			let payload: string;
			try {
				const body = new Uint8Array(await request.arrayBuffer());
				if (body.byteLength > MAX_PUSH_BODY_BYTES) {
					return json(413, { error: 'payload too large' });
				}
				const plain = await decryptWebPush(body, sub.privateJwk, b64urlDecode(sub.auth));
				payload = new TextDecoder().decode(plain);
			} catch (e) {
				console.log(`decrypt failed for ${id}: ${String(e)}`);
				return json(400, { error: 'decrypt failed' });
			}

			// 購読単位のフィルタに合わない通知は、Misskey へは成功で応えつつ FCM 送信だけ
			// スキップする（410 を返すと Misskey 側の購読が壊れ、再オンで即復帰できなくなる）
			if (!shouldDeliver(sub.filters, payload)) {
				console.log(`push for ${id} filtered out`);
				return new Response(null, { status: 201 });
			}

			if (env.FCM_SERVICE_ACCOUNT == null) {
				// Firebase 未設定の間の疎通確認用（wrangler tail で復号結果の種別だけ見える）
				console.log(`decrypted push for ${id} (${payload.length} bytes, FCM not configured): ${payload.slice(0, 120)}`);
				return new Response(null, { status: 201 });
			}

			try {
				const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT) as ServiceAccount;
				// リアクション通知なら絵文字の画像 URL を添える（解決失敗は null = 画像なし）
				// 「内容を伏せる」設定のときは、送り主も画像も端末へ送らない（ロック画面に出さない）
				const hideContent = sub.style?.detail === 'none';
				const imageUrl = hideContent ? null : await resolveNotificationImage(payload, sub.instanceUrl, env.SUBS);
				const sender = hideContent ? null : extractSender(payload);
				// style.serverName 未設定（旧シェル）の保険としてインスタンスのホスト名を使う
				let style = sub.style;
				if (style != null && style.title === 'server' && style.serverName == null) {
					try { style = { ...style, serverName: new URL(sub.instanceUrl).hostname }; } catch { /* instanceUrl 不正時はそのまま */ }
				}
				// 購読 id とインスタンスは「内容を伏せる」設定でも送る（ロック画面には出ない値で、
				// タップしたときに受け取ったアカウントへ切り替えるのに要る）
				const result = await sendToFcm(sa, sub.fcmToken, payload, imageUrl, style, sender,
					{ subscriptionId: id, instanceUrl: sub.instanceUrl });
				// 配送の追跡用（本文は出さない。種別・画像/送り主の有無・結果のみ）
				let kind = '?';
				try { kind = String(JSON.parse(payload)?.body?.type ?? JSON.parse(payload)?.type ?? '?'); } catch { /* 種別不明 */ }
				console.log(`push ${id.slice(0, 6)}: type=${kind} image=${imageUrl != null} sender=${sender != null} fcm=${result.ok ? 'ok' : 'ng'}`);
				if (result.ok) {
					if (sub.confirmed !== true) {
						// 実配送できた購読は TTL を外して確定にする
						await env.SUBS.put(`sub:${id}`, JSON.stringify({ ...sub, confirmed: true }));
					}
					return new Response(null, { status: 201 });
				}
				if (result.unregistered) {
					await env.SUBS.delete(`sub:${id}`);
					console.log(`sub ${id} unregistered, deleted: ${result.detail}`);
					return new Response(null, { status: 410 });
				}
				console.log(`fcm send failed for ${id}: ${result.detail}`);
				return json(502, { error: 'fcm send failed' });
			} catch (e) {
				console.log(`fcm pipeline error for ${id}: ${String(e)}`);
				return json(502, { error: 'fcm send failed' });
			}
		}

		return json(404, { error: 'not found' });
	},
} satisfies ExportedHandler<Env>;
