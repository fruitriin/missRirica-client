// 通知をタップしたときに開く画面（frontend 内のパス）を決める。
// 正は Misskey 本家の Service Worker（packages/sw/src/sw.ts の notificationclick。
// アクションボタンを使わない既定のタップ）で、同じ開く先をアプリでも再現する:
//
// | push の type        | 通知の種類（body.type）   | 開く先                         |
// |---------------------|---------------------------|--------------------------------|
// | notification        | receiveFollowRequest      | /my/follow-requests            |
// | notification        | reaction                  | /notes/<note.id>               |
// | notification        | ノートを持つもの全般       | /notes/<note.id>               |
// |                     | （mention・reply・renote・quote・note・pollEnded など） |  |
// | notification        | ユーザーだけを持つもの     | /@<acct>                       |
// |                     | （follow・followRequestAccepted など）                  |  |
// | notification        | それ以外（実績・ログイン・  | （PWA は何も開かない）→        |
// |                     | エクスポート完了・app など）| /my/notifications              |
// | unreadAntennaNote   | -                         | /timeline/antenna/<antenna.id> |
// | newChatMessage      | -                         | /chat/room/<toRoomId> か        |
// |                     |                           | /chat/user/<fromUserId>        |
//
// 「それ以外」は PWA ではウィンドウを開かない（既に開いているタブが前に出るだけ）が、
// アプリではアカウントを切り替えて開く以上どこかに着地させる必要があるので、通知一覧にする。
// シェル（src/shell/launcher.js の notificationOpenPath）にも同じ規則の写しがある
// （この値を持たない旧 relay からの通知の受け皿）。変えるときは両方そろえる

/** 開く先にできない値（パスを壊す・別のパスに抜ける文字を含む）は使わない */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_USERNAME = /^[A-Za-z0-9_]{1,128}$/;
const SAFE_HOST = /^[^\s/?#@\\]{1,253}$/;

export const NOTIFICATIONS_PATH = '/my/notifications';

function acctPath(user: unknown): string | null {
	if (user == null || typeof user !== 'object') return null;
	const { username, host } = user as { username?: unknown; host?: unknown };
	if (typeof username !== 'string' || !SAFE_USERNAME.test(username)) return null;
	if (host == null) return `/@${username}`;
	if (typeof host !== 'string' || !SAFE_HOST.test(host)) return null;
	return `/@${username}@${host}`;
}

function idPath(prefix: string, id: unknown): string | null {
	return typeof id === 'string' && SAFE_ID.test(id) ? `${prefix}${id}` : null;
}

/**
 * Misskey の push ペイロード（復号済み JSON 文字列）から、タップで開くパスを返す。
 * 通知を表示しない種類（readAllNotifications）や壊れたペイロードは null
 */
export function resolveOpenPath(payloadJson: string, preParsed?: unknown): string | null {
	let parsed: { type?: unknown; body?: Record<string, unknown> } | null;
	if (preParsed !== undefined) {
		parsed = (preParsed != null && typeof preParsed === 'object') ? preParsed as { type?: unknown; body?: Record<string, unknown> } : null;
	} else {
		try {
			parsed = JSON.parse(payloadJson);
		} catch {
			return null;
		}
	}
	const body = parsed?.body;
	if (body == null || typeof body !== 'object') return null;
	switch (parsed?.type) {
		case 'notification': {
			if (body.type === 'receiveFollowRequest') return '/my/follow-requests';
			const note = body.note as { id?: unknown } | undefined;
			if (note != null) return idPath('/notes/', note.id) ?? NOTIFICATIONS_PATH;
			if (body.user != null) return acctPath(body.user) ?? NOTIFICATIONS_PATH;
			return NOTIFICATIONS_PATH;
		}
		case 'unreadAntennaNote':
			return idPath('/timeline/antenna/', (body.antenna as { id?: unknown } | undefined)?.id) ?? NOTIFICATIONS_PATH;
		case 'newChatMessage':
			return (body.toRoomId != null
				? idPath('/chat/room/', body.toRoomId)
				: idPath('/chat/user/', body.fromUserId)) ?? NOTIFICATIONS_PATH;
		default:
			return null;
	}
}

/** 受け取ったユーザーの id（push ペイロード最上位の userId）。無ければ null */
export function extractReceiverId(payloadJson: string, preParsed?: unknown): string | null {
	try {
		const obj = preParsed !== undefined ? (preParsed as { userId?: unknown } | null) : JSON.parse(payloadJson);
		const userId = obj?.userId;
		return typeof userId === 'string' && SAFE_ID.test(userId) ? userId : null;
	} catch {
		return null;
	}
}
