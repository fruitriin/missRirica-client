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
 * 通知表示ではなく既読同期などの制御用イベント。
 * 現 Misskey の PushNotificationsTypes で実在するのは readAllNotifications で、
 * 残りの 6 種は fork や将来拡張による既読系イベント誤発報を防ぐための防御的ガード
 */
const SILENT_EVENT_TYPES = new Set([
	'readAllNotifications',
	'readNotifications',
	'readAllUnreadMentions',
	'readAllUnreadSpecifiedNotes',
	'readAllMessagingMessages',
	'readAllAntennas',
	'readAllAnnouncements',
]);

/**
 * このペイロードを FCM に配送すべきか。
 * - readAllNotifications 等のサイレント制御イベントは filters の有無にかかわらず送らない
 *   （送ると FCM 側で「新しい通知」の音付き通知が誤発報してしまう）
 * - filters なし（既存購読・未設定）は上記以外を通す
 * - enabled: false はどの種類も止める
 * - チャット・アンテナは chat / antenna が false のときだけ止める（types は見ない）
 * - 壊れたペイロードは従来どおり送る側（buildNotification が既定文言にする）
 */
export function shouldDeliver(filters: NotificationFilters | undefined, payloadJson: string, preParsed?: unknown): boolean {
	if (filters?.enabled === false) return false;
	let parsed: { type?: unknown; body?: { type?: unknown } } | null = null;
	if (preParsed !== undefined) {
		parsed = (preParsed != null && typeof preParsed === 'object') ? preParsed as { type?: unknown; body?: { type?: unknown } } : null;
	} else {
		try {
			parsed = JSON.parse(payloadJson);
		} catch {
			return true;
		}
	}
	if (typeof parsed?.type === 'string' && SILENT_EVENT_TYPES.has(parsed.type)) {
		return false;
	}
	if (filters == null) return true;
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
