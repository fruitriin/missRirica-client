// リアクション絵文字の画像 URL 解決（Plan 0011）。
// 通知ペイロードの body.reaction（Unicode 絵文字 or `:name@host:` 形式）から、
// FCM の通知画像に使える公開 https URL を組み立てる。解決できなければ null（画像なし表示）。

/** twemoji のバージョン（jdecked/twemoji。jsDelivr の公開 CDN）。更新時はここだけ変える */
const TWEMOJI_VERSION = '15.1.0';

export type ParsedReaction =
	| { kind: 'unicode'; emoji: string }
	| { kind: 'custom'; name: string; host: string | null };

/** `:name@.:` / `:name@host:` / `:name:` / Unicode 絵文字 を区別する */
export function parseReaction(reaction: unknown): ParsedReaction | null {
	if (typeof reaction !== 'string' || reaction === '') return null;
	const m = /^:([\w+-]+)(?:@([\w.-]+))?:$/.exec(reaction);
	if (m != null) {
		// `@.` と host なしはローカル（接続先インスタンス自身）の絵文字
		const host = m[2] == null || m[2] === '.' ? null : m[2];
		return { kind: 'custom', name: m[1], host };
	}
	return { kind: 'unicode', emoji: reaction };
}

/**
 * Unicode 絵文字 → twemoji の PNG URL。
 * twemoji の命名規約: コードポイントを小文字 hex で '-' 連結。単一文字 + VS16 のときは
 * fe0f を落とす（twemoji のアセット名は fe0f なしが基本形のため）
 */
export function twemojiUrl(emoji: string): string | null {
	const points = [...emoji].map((c) => c.codePointAt(0) ?? 0);
	if (points.length === 0) return null;
	let codes = points.map((p) => p.toString(16));
	if (!codes.includes('200d')) codes = codes.filter((c) => c !== 'fe0f');
	if (codes.length === 0) return null;
	return `https://cdn.jsdelivr.net/gh/jdecked/twemoji@${TWEMOJI_VERSION}/assets/72x72/${codes.join('-')}.png`;
}

/** KV キャッシュの最小インターフェース（テストでモックしやすくする） */
export interface EmojiCache {
	get(key: string): Promise<string | null>;
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

const CACHE_TTL = 24 * 60 * 60; // 1日（成功キャッシュ）
const NEGATIVE_TTL = 10 * 60; // 10分（404/410 のみ短 TTL で負キャッシュ）
const NEGATIVE = '-'; // 解決失敗の負キャッシュ値
const EMOJI_FETCH_TIMEOUT_MS = 2_000;
const L1_MAX_ENTRIES = 500;
const L1_TTL_MS = 60 * 60 * 1000;

// isolate 内の L1 キャッシュ（同一絵文字の連続リアクションで KV 読み出しを省く）
const l1Cache = new Map<string, { value: string; expiresAt: number }>();
export function clearEmojiL1Cache(): void {
	l1Cache.clear();
}

function l1Get(key: string): string | null {
	const entry = l1Cache.get(key);
	if (entry == null) return null;
	if (Date.now() > entry.expiresAt) {
		l1Cache.delete(key);
		return null;
	}
	return entry.value;
}

function l1Set(key: string, value: string, ttlMs: number): void {
	if (!l1Cache.has(key) && l1Cache.size >= L1_MAX_ENTRIES) {
		const oldest = l1Cache.keys().next().value;
		if (oldest !== undefined) l1Cache.delete(oldest);
	}
	l1Cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/**
 * カスタム絵文字をインスタンスの公開 API（GET /api/emoji?name=）で URL に解決する。
 * リモート絵文字（host 付き）は /emoji/<name>@<host>.webp を直接組み立てる。
 * 結果は L1 + KV にキャッシュし、一時障害（502/タイムアウト等）は負キャッシュしない
 */
export async function resolveCustomEmojiUrl(
	instanceUrl: string,
	name: string,
	host: string | null,
	cache: EmojiCache,
	waitUntil?: (p: Promise<unknown>) => void,
): Promise<string | null> {
	const fullName = host == null ? name : `${name}@${host}`;
	let origin: string;
	try {
		origin = new URL(instanceUrl).origin;
	} catch {
		return null;
	}
	// リモート絵文字は /api/emoji では引けない（ローカル絵文字専用）。インスタンスの画像ルート
	// /emoji/<name>@<host>.webp はリモート絵文字もメディアプロキシへ転送して返すのでそれを使う
	// （2026-12-02 実機でリモート絵文字のリアクション画像が付かなかった）
	if (host != null) {
		return `${origin}/emoji/${encodeURIComponent(name)}@${encodeURIComponent(host)}.webp`;
	}
	const cacheKey = `emoji:${origin}:${fullName}`;
	const l1Hit = l1Get(cacheKey);
	if (l1Hit != null) return l1Hit === NEGATIVE ? null : l1Hit;

	const cached = await cache.get(cacheKey).catch(() => null);
	if (cached != null) {
		l1Set(cacheKey, cached, cached === NEGATIVE ? NEGATIVE_TTL * 1000 : L1_TTL_MS);
		return cached === NEGATIVE ? null : cached;
	}

	let resolved: string | null = null;
	let definitelyMissing = false;
	try {
		const res = await fetch(`${origin}/api/emoji?name=${encodeURIComponent(fullName)}`, {
			redirect: 'manual',
			signal: AbortSignal.timeout(EMOJI_FETCH_TIMEOUT_MS),
		});
		if (res.ok) {
			const body = await res.json<{ url?: unknown }>().catch(() => null);
			resolved = httpsUrl(body?.url);
		} else {
			if (res.status === 404 || res.status === 410) definitelyMissing = true;
			await res.body?.cancel();
		}
	} catch { /* タイムアウト・ネットワークエラーは負キャッシュせず画像なしに退避 */ }

	if (resolved != null) {
		l1Set(cacheKey, resolved, L1_TTL_MS);
		const putPromise = cache.put(cacheKey, resolved, { expirationTtl: CACHE_TTL }).catch(() => {});
		if (waitUntil != null) waitUntil(putPromise);
		else await putPromise;
	} else if (definitelyMissing) {
		l1Set(cacheKey, NEGATIVE, NEGATIVE_TTL * 1000);
		const putPromise = cache.put(cacheKey, NEGATIVE, { expirationTtl: NEGATIVE_TTL }).catch(() => {});
		if (waitUntil != null) waitUntil(putPromise);
		else await putPromise;
	}
	return resolved;
}

/** 添付ファイルのうち、閲覧注意でない最初の画像の URL（サムネイル優先）。無ければ null */
export function firstAttachedImageUrl(files: unknown): string | null {
	if (!Array.isArray(files)) return null;
	for (const file of files) {
		if (file == null || typeof file !== 'object') continue;
		const f = file as { type?: unknown; isSensitive?: unknown; thumbnailUrl?: unknown; url?: unknown };
		if (typeof f.type !== 'string' || !f.type.startsWith('image/')) continue;
		if (f.isSensitive === true) continue;
		for (const candidate of [f.thumbnailUrl, f.url]) {
			const valid = httpsUrl(candidate);
			if (valid != null) return valid;
		}
	}
	return null;
}

function httpsUrl(v: unknown): string | null {
	if (typeof v !== 'string' || !v.startsWith('https://')) return null;
	try {
		return new URL(v).protocol === 'https:' ? v : null;
	} catch {
		return null;
	}
}

/**
 * 通知に添える画像の URL を決める。
 * - リアクション通知: その絵文字（カスタム絵文字は /api/emoji、Unicode は twemoji）
 * - 相手ユーザーのいる通知（メンション・返信・フォロー等）: ノートの添付画像、無ければ相手のアバター
 *   （Android では通知のサムネイルとして出る。iOS は NSE で添付画像にする）
 * - チャット（newChatMessage）: 添付の画像、無ければ送り主のアバター
 * - アンテナ（unreadAntennaNote）: ノートの添付画像、無ければ投稿者のアバター
 * 閲覧注意（isSensitive）の画像はロック画面に出さないので飛ばす。
 * 決められない・解決失敗は null（従来どおり画像なしで表示する）
 */
export async function resolveNotificationImage(
	payloadJson: string,
	instanceUrl: string,
	cache: EmojiCache,
	options?: { parsed?: unknown; waitUntil?: (p: Promise<unknown>) => void },
): Promise<string | null> {
	type ParsedNotificationPayload = {
		type?: unknown;
		body?: {
			type?: unknown;
			reaction?: unknown;
			user?: { avatarUrl?: unknown };
			note?: { files?: unknown; user?: { avatarUrl?: unknown } };
			file?: unknown;
			fromUser?: { avatarUrl?: unknown };
		};
	};
	let parsed: ParsedNotificationPayload | null = null;
	if (options?.parsed !== undefined) {
		parsed = (options.parsed != null && typeof options.parsed === 'object') ? options.parsed as ParsedNotificationPayload : null;
	} else {
		try {
			parsed = JSON.parse(payloadJson);
		} catch {
			return null;
		}
	}
	const body = parsed?.body;
	if (body == null || typeof body !== 'object') return null;

	if (parsed?.type === 'newChatMessage') {
		return firstAttachedImageUrl(body.file != null ? [body.file] : null) ?? httpsUrl(body.fromUser?.avatarUrl);
	}
	if (parsed?.type === 'unreadAntennaNote') {
		return firstAttachedImageUrl(body.note?.files) ?? httpsUrl(body.note?.user?.avatarUrl);
	}
	if (parsed?.type !== 'notification') return null;

	if (body.type === 'reaction') {
		const reaction = parseReaction(body.reaction);
		if (reaction == null) return null;
		if (reaction.kind === 'unicode') return twemojiUrl(reaction.emoji);
		return resolveCustomEmojiUrl(instanceUrl, reaction.name, reaction.host, cache, options?.waitUntil);
	}

	// ノートに画像が添付されていれば、その画像（サムネイル優先）を出す
	return firstAttachedImageUrl(body.note?.files) ?? httpsUrl(body.user?.avatarUrl);
}
