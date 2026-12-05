// 報告に付けるタグ screen（今の画面の種類）を、パスからルートの形にして作る（2026-12-05）。
// 例 /notes/9xyz1abc → /notes/:id、/@alice@misskey.io/notes → /@:user/notes、/settings/profile → /settings/:page。
// ノートの id・ユーザー名・ハッシュタグなどはタグに入れない（利用者に結び付くうえ、値の種類が増えすぎて絞り込みに使えない）。
// 残すのは小文字の英単語の区切り（notes・chat・room など Misskey のルートの固定部分）だけで、それ以外は :id などに置き換える。
//
// Sentry の SDK に依存しない純粋な関数。node --test で確かめる（test/shell/sentry-screen-route.test.mjs）

// 次の区切りが id になるもの（id がたまたま英字だけでも :id にする）。new・edit などの固定の区切りは残す
const ID_AFTER = new Set([
	'notes', 'clips', 'channels', 'gallery', 'play', 'flash', 'pages', 'lists', 'antennas', 'announcements',
	'room', 'folder', 'file', 'g', 'roles', 'role', 'avatar-decorations',
]);
const ID_LITERALS = new Set(['new', 'edit', 'featured', 'my', 'liked', 'mine', 'following', 'followers', 'popular', 'recent']);
// 次の区切りが設定などの画面名になるもの（画面名の種類は少ないが、:page にまとめる）
const PAGE_AFTER = new Set(['settings', 'admin']);
// 次の区切りがハッシュタグになるもの
const TAG_AFTER = new Set(['tags', 'user-tags']);
// 次の区切りがサーバーのホストになるもの
const HOST_AFTER = new Set(['instance-info']);
// 次の区切りがトークン・セッション・確認コードになるもの
const TOKEN_AFTER = new Set(['auth', 'miauth', 'signup-complete', 'reset-password', 'verify-email']);

const MAX_SEGMENTS = 5;

// Misskey のルートの固定部分（小文字の英単語とハイフン）。数字を含むものは id とみなす
const WORD_RE = /^[a-z][a-z-]{0,31}$/;
// シェルの同梱のファイル（/index.html など）
const FILE_RE = /^[a-z][a-z0-9-]{0,31}\.html$/;

function shapeSegment(segment, prev, index) {
	if (segment.startsWith('@')) return '@:user';
	if (prev != null) {
		if (PAGE_AFTER.has(prev)) return ':page';
		if (TAG_AFTER.has(prev)) return ':tag';
		if (HOST_AFTER.has(prev)) return ':host';
		if (TOKEN_AFTER.has(prev)) return ':token';
		if (ID_AFTER.has(prev) && !ID_LITERALS.has(segment)) {
			// /chat/room/:id・/chat/user/:id のように、区切りの単語のあとは id
			return ':id';
		}
		if (prev === 'user' && index >= 2) return ':id';
	}
	if (WORD_RE.test(segment)) return segment;
	if (index === 0 && FILE_RE.test(segment)) return segment;
	return ':id';
}

/**
 * パス（location.pathname）をルートの形にする。クエリとハッシュは落とす。
 * 区切りが MAX_SEGMENTS を超えたら、それ以降は /… にまとめる
 */
export function routeShape(path) {
	if (typeof path !== 'string' || path === '') return '/';
	const pathname = path.replace(/[?#][\s\S]*$/, '');
	const segments = pathname.split('/').filter((s) => s !== '');
	if (segments.length === 0) return '/';
	const shaped = [];
	let prev = null;
	for (let i = 0; i < segments.length && i < MAX_SEGMENTS; i++) {
		let segment;
		try {
			segment = decodeURIComponent(segments[i]);
		} catch {
			segment = segments[i];
		}
		const s = shapeSegment(segment, prev, i);
		shaped.push(s);
		// 置き換えた区切りは、次の区切りの手がかりにしない（/notes/:id/edit の edit を id にしないため）
		prev = s.startsWith(':') || s.startsWith('@') ? null : s;
	}
	if (segments.length > MAX_SEGMENTS) shaped.push('…');
	return `/${shaped.join('/')}`;
}
