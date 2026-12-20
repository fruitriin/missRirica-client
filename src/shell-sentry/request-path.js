// 通信の記録（breadcrumb）とタグに載せる、リクエストのパスの形（2026-12-20、Plan 0015 項目 3・4）。
// 例 /api/notes/show → そのまま、/notes/9xyz1abc2d.json → /notes/:id.json、/avatar/@alice@misskey.io → /avatar/@:user、
// /vite/2026.11.1/ja-JP/rPC8JM0De.js → /vite/:id/ja-JP/:id.js。
//   - Misskey の API（/api/…）の名前は残す（どの API の失敗かを見るため。API の名前に利用者の情報は入らない）
//   - それ以外のパスにあるユーザー名（@…）・ノートやファイルの id は伏せる（どのユーザー・どの投稿を見ていたかに結び付くため）。
//     2 区切り目から後ろの英字の区切りを残すのは、中身が名前や id にならない既知のパス（/vite/・/client-assets/・/emoji/ など）だけで、
//     ほか（/users/alice・/identicon/alice・外部サイトのパス）は :id にする
// クエリとハッシュは落とす（scrub.js の scrubUrl と同じ扱い）。
//
// Sentry の SDK に依存しない純粋な関数。node --test で確かめる（test/shell/sentry-request-path.test.mjs）

// API の名前の区切り（notes・show-partial-bulk・users/get-frequently-replied-users・2fa・v2 など）。
// 数字を含む 6 文字以上（id らしいもの）は伏せる。API の名前は長いことがあるので、長さだけでは伏せない
const API_SEGMENT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
// 2 区切り目から後ろの英字の区切りを残すパス（シェルと Misskey の静的なファイル。名前や id が入らない）
const STRUCTURAL_ROOTS = new Set(['vite', 'client-assets', 'static-assets', 'assets', 'twemoji', 'fluent-emoji', 'emoji', 'fonts']);
// API 以外のパスで残す区切り（英字・ハイフン・下線だけ。notes・proxy・vite・ja-JP・blob_cat など）
const WORD_RE = /^[A-Za-z][A-Za-z_-]{0,31}$/;
// 拡張子（.json・.webp・.js など）
const EXT_RE = /^(.*?)(\.[A-Za-z][A-Za-z0-9]{0,7})$/;

const MAX_SEGMENTS = 6;

/** 数字を含む 6 文字以上・24 文字以上の英数字は id とみなす（Misskey の aid・ULID・ハッシュ名など） */
export function looksLikeId(segment) {
	if (typeof segment !== 'string') return false;
	return (/\d/.test(segment) && segment.length >= 6) || segment.length >= 24;
}

function decode(segment) {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

function shapeApiSegment(segment) {
	return API_SEGMENT_RE.test(segment) && !(/\d/.test(segment) && segment.length >= 6) ? segment : ':id';
}

/** keepWords が false なら、英字だけの区切りも伏せる（拡張子は残す） */
function shapeOtherSegment(segment, keepWords) {
	if (segment.startsWith('@')) return '@:user';
	if (segment === ':id' || segment === '…') return segment;
	if (WORD_RE.test(segment)) return keepWords ? segment : ':id';
	const m = EXT_RE.exec(segment);
	if (m != null) {
		const base = m[1];
		return `${keepWords && WORD_RE.test(base) && !looksLikeId(base) ? base : ':id'}${m[2].toLowerCase()}`;
	}
	return ':id';
}

/**
 * パス（/api/… や /notes/<id>.json）を、id とユーザー名を伏せた形にする。クエリとハッシュは落とす。
 * 区切りが MAX_SEGMENTS を超えたら、それ以降は /… にまとめる。パスでなければ null
 */
export function shapeRequestPath(path) {
	if (typeof path !== 'string' || !path.startsWith('/')) return null;
	const pathname = path.replace(/[?#][\s\S]*$/, '');
	const segments = pathname.split('/').filter((s) => s !== '').map(decode);
	if (segments.length === 0) return '/';
	const api = segments[0] === 'api';
	const structural = STRUCTURAL_ROOTS.has(segments[0]);
	const shaped = segments.slice(0, MAX_SEGMENTS).map((s, i) => {
		if (api && i > 0) return shapeApiSegment(s);
		return shapeOtherSegment(s, i === 0 || structural);
	});
	if (segments.length > MAX_SEGMENTS && shaped[shaped.length - 1] !== '…') shaped.push('…');
	return `/${shaped.join('/')}`;
}

const MAX_TAG_LENGTH = 120;

/**
 * タグに載せるパスの形（値の種類を増やしすぎないため）。/api/… はそのまま、それ以外は先頭 2 区切りまでにして残りを /… にまとめる。
 * Sentry のタグの値の上限（200 文字）に掛からないよう、MAX_TAG_LENGTH 文字で切る
 */
export function requestPathTag(shapedPath) {
	if (typeof shapedPath !== 'string') return shapedPath;
	let tag = shapedPath;
	if (!shapedPath.startsWith('/api/')) {
		const segments = shapedPath.split('/').filter((s) => s !== '');
		if (segments.length > 2) tag = `/${segments.slice(0, 2).join('/')}/…`;
	}
	return tag.length > MAX_TAG_LENGTH ? `${tag.slice(0, MAX_TAG_LENGTH - 1)}…` : tag;
}

const ABSOLUTE_URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * URL を「スキーム・ホスト＋伏せたパス」にする（breadcrumb の data.url 用）。相対のパスはパスだけを伏せる。
 * 解釈できない値はクエリとハッシュだけ落として返す
 */
export function shapeRequestUrl(value) {
	if (typeof value !== 'string' || value === '') return value;
	if (ABSOLUTE_URL_RE.test(value)) {
		try {
			const u = new URL(value);
			return `${u.protocol}//${u.host}${shapeRequestPath(u.pathname) ?? ''}`;
		} catch {
			return value.replace(/[?#][\s\S]*$/, '');
		}
	}
	return shapeRequestPath(value) ?? value.replace(/[?#][\s\S]*$/, '');
}
