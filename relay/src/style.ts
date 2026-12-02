// Plan 0011 項目6: 通知文面の組み立てスタイル。
// タイトルの主役（user/server/app）× 本文の詳しさ（full/name/none）×
// 名前のカスタム絵文字除去（stripName）の3軸で、玉突きの対応表に従って組み立てる。
// 対応表の正は Plan 0011 の項目6。

export interface NotificationStyle {
	/** タイトルに出すもの: 相手の名前 / サーバー名 / アプリ名のみ */
	title: 'user' | 'server' | 'app';
	/** 本文の詳しさ: 本文まで / 相手まで / 伏せる */
	detail: 'full' | 'name' | 'none';
	/** 表示名（とリアクションの `:code:`）からカスタム絵文字コードを除去する */
	stripName: boolean;
	/** title='server' のときに使う表示名。シェルが台帳の instanceName を送る */
	serverName?: string;
}

export const DEFAULT_STYLE: NotificationStyle = { title: 'user', detail: 'full', stripName: false };

const TITLES = ['user', 'server', 'app'] as const;
const DETAILS = ['full', 'name', 'none'] as const;

/** PATCH で受けた style を検証して正規化する。不正なら null */
export function sanitizeStyle(input: unknown): NotificationStyle | null {
	if (input == null || typeof input !== 'object') return null;
	const o = input as Record<string, unknown>;
	const title = TITLES.includes(o.title as never) ? o.title as NotificationStyle['title'] : null;
	const detail = DETAILS.includes(o.detail as never) ? o.detail as NotificationStyle['detail'] : null;
	if (title == null || detail == null || typeof o.stripName !== 'boolean') return null;
	const style: NotificationStyle = { title, detail, stripName: o.stripName };
	if (typeof o.serverName === 'string' && o.serverName.length > 0) {
		style.serverName = Array.from(o.serverName).slice(0, 64).join('');
	}
	return style;
}

/** Misskey のカスタム絵文字コード（`:name:` / `:name@host:`）を取り除く */
export function stripEmojiCodes(text: string): string {
	return text.replace(/:[0-9A-Za-z_+-]+(?:@[0-9A-Za-z_.-]+)?:/g, '').replace(/\s{2,}/g, ' ').trim();
}
