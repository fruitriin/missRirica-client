// 購読単位の通知フィルタ（Plan 0011）。
// 設定はシェルが PATCH /subscriptions/:id で relay に保存し、配送時にここで判定する。
// 通知の抑制はクライアント側では成立しない（FCM の notification は OS が直接表示し、
// iOS は NSE なしに破棄できない）ため、relay の配送時フィルタが唯一の抑制点になる。

/** 通知種別の UI 区分（7区分）。未知の種別は 'other' に落ちる */
export const FILTER_CATEGORIES = ['mention', 'reply', 'quote', 'renote', 'reaction', 'follow', 'other'] as const;
export type FilterCategory = (typeof FILTER_CATEGORIES)[number];

export interface NotificationFilters {
	/** false で通知全体をオフ（購読は維持する） */
	enabled?: boolean;
	/** 受信する区分。省略時は全区分（Misskey の通知〔type='notification'〕だけに効く） */
	types?: FilterCategory[];
	/**
	 * チャット（newChatMessage）を送るか。省略時は送る。
	 * types の 7 区分より後に足した種類なので別のキーにしている（保存済みの types にチャットが無くても止まらないように）
	 */
	chat?: boolean;
	/** アンテナ（unreadAntennaNote）を送るか。省略時は送る。chat と同じ理由で別のキー */
	antenna?: boolean;
}

/** Misskey の通知種別（body.type）を UI の7区分へ寄せる */
export function categoryOf(notificationType: unknown): FilterCategory {
	switch (notificationType) {
		case 'mention': return 'mention';
		case 'reply': return 'reply';
		case 'quote': return 'quote';
		case 'renote': return 'renote';
		case 'reaction': return 'reaction';
		case 'follow':
		case 'receiveFollowRequest':
		case 'followRequestAccepted':
			return 'follow';
		default:
			return 'other';
	}
}

/**
 * このペイロードを FCM に配送すべきか。
 * - filters なし（既存購読・未設定）は全部通す
 * - enabled: false はどの種類も止める
 * - チャット・アンテナは chat / antenna が false のときだけ止める（types は見ない）
 * - それ以外のイベント（readAllNotifications 等）はフィルタ対象外として通す
 * - 壊れたペイロードは従来どおり送る側（buildNotification が既定文言にする）
 */
export function shouldDeliver(filters: NotificationFilters | undefined, payloadJson: string): boolean {
	if (filters == null) return true;
	if (filters.enabled === false) return false;
	let parsed: { type?: unknown; body?: { type?: unknown } } | null = null;
	try {
		parsed = JSON.parse(payloadJson);
	} catch {
		return true;
	}
	switch (parsed?.type) {
		case 'notification':
			return !Array.isArray(filters.types) || filters.types.includes(categoryOf(parsed.body?.type));
		case 'newChatMessage':
			return filters.chat !== false;
		case 'unreadAntennaNote':
			return filters.antenna !== false;
		default:
			return true;
	}
}

/**
 * PATCH ボディの filters を検証して正規化する。不正な形は null（400 にする）。
 * `{}` は「フィルタ解除（全部通す）」として有効
 */
export function sanitizeFilters(input: unknown): NotificationFilters | null {
	if (input == null || typeof input !== 'object' || Array.isArray(input)) return null;
	const obj = input as Record<string, unknown>;
	const out: NotificationFilters = {};
	if ('enabled' in obj) {
		if (typeof obj.enabled !== 'boolean') return null;
		out.enabled = obj.enabled;
	}
	if ('types' in obj) {
		if (!Array.isArray(obj.types) || obj.types.length > FILTER_CATEGORIES.length) return null;
		const types: FilterCategory[] = [];
		for (const t of obj.types) {
			if (!(FILTER_CATEGORIES as readonly string[]).includes(t as string)) return null;
			if (!types.includes(t as FilterCategory)) types.push(t as FilterCategory);
		}
		out.types = types;
	}
	for (const key of ['chat', 'antenna'] as const) {
		if (key in obj) {
			if (typeof obj[key] !== 'boolean') return null;
			out[key] = obj[key];
		}
	}
	return out;
}
