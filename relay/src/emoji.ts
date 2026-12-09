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

const CACHE_TTL = 24 * 60 * 60; // 1日
const NEGATIVE = '-'; // 解決失敗の負キャッシュ値

/**
 * カスタム絵文字をインスタンスの公開 API（GET /api/emoji?name=）で URL に解決する。
 * リモート絵文字（host 付き）は `name@host` のまま渡す（解決できないインスタンスでは
 * 404 になるので負キャッシュして退避）。結果は KV に1日キャッシュする
 */
export async function resolveCustomEmojiUrl(
	instanceUrl: string,
	name: string,
	host: string | null,
	cache: EmojiCache,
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
	const cached = await cache.get(cacheKey).catch(() => null);
	if (cached != null) return cached === NEGATIVE ? null : cached;

	let resolved: string | null = null;
	try {
		const res = await fetch(`${origin}/api/emoji?name=${encodeURIComponent(fullName)}`, {
			signal: AbortSignal.timeout(5000),
		});
		if (res.ok) {
			const body = await res.json<{ url?: unknown }>().catch(() => null);
			resolved = httpsUrl(body?.url);
		} else {
			await res.body?.cancel();
		}
	} catch { /* タイムアウト・ネットワークエラーは画像なしに退避 */ }

	await cache.put(cacheKey, resolved ?? NEGATIVE, { expirationTtl: CACHE_TTL }).catch(() => {});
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
): Promise<string | null> {
	let parsed: {
		type?: unknown;
		body?: {
			type?: unknown;
			reaction?: unknown;
			user?: { avatarUrl?: unknown };
			note?: { files?: unknown; user?: { avatarUrl?: unknown } };
			file?: unknown;
			fromUser?: { avatarUrl?: unknown };
		};
	} | null = null;
	try {
		parsed = JSON.parse(payloadJson);
	} catch {
		return null;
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
		return resolveCustomEmojiUrl(instanceUrl, reaction.name, reaction.host, cache);
	}

	// ノートに画像が添付されていれば、その画像（サムネイル優先）を出す
	return firstAttachedImageUrl(body.note?.files) ?? httpsUrl(body.user?.avatarUrl);
}
