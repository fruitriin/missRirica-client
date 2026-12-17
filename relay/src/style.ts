// 通知文面の組み立てスタイル。
// タイトルの主役（user/server/self/serverSelf/app）× 本文の詳しさ（full/name/none）×
// 名前のカスタム絵文字除去（stripName）の3軸で、玉突きの対応表に従って組み立てる。
// 対応表の詳細は .claude/addf/knowhow/webpush-fcm-relay.md を参照。

export interface NotificationStyle {
	/**
	 * タイトルに出すもの: 相手の名前 / サーバー名 / 自分の名前とサーバー名 / アプリ名のみ。
	 * self は複数アカウント運用で「どのアカウント宛てか」を見分ける用（オーナー要望 2026-12-02）。
	 * self = 「自分の名前 [サーバー名]」、serverSelf = 「[サーバー名] 自分の名前」
	 */
	title: 'user' | 'server' | 'self' | 'serverSelf' | 'app';
	/** 本文の詳しさ: 本文まで / 相手まで / 伏せる */
	detail: 'full' | 'name' | 'none';
	/** 表示名（とリアクションの `:code:`）からカスタム絵文字コードを除去する */
	stripName: boolean;
	/** サーバーの表示名。シェルが台帳の instanceName を送る */
	serverName?: string;
	/** サーバーの略称（/api/meta の shortName）。シェルが送る */
	serverShortName?: string;
	/** 略称が設定されていれば、サーバー名の代わりに使う */
	preferShortName?: boolean;
	/** 自分（通知を受け取るアカウント）の表示名。title='self' で使う。シェルが送る */
	accountName?: string;
}

export const DEFAULT_STYLE: NotificationStyle = { title: 'user', detail: 'full', stripName: false };

const TITLES = ['user', 'server', 'self', 'serverSelf', 'app'] as const;

/** 自分の名前とサーバー名の併記（どちらかが無ければある方だけ。両方無ければ null） */
export function selfLabel(accountName: string | undefined, server: string | undefined, serverFirst: boolean): string | null {
	const serverPart = server ? `[${server}]` : undefined;
	const parts = serverFirst ? [serverPart, accountName] : [accountName, serverPart];
	const label = parts.filter(Boolean).join(' ');
	return label === '' ? null : label;
}
const DETAILS = ['full', 'name', 'none'] as const;

const shortText = (v: unknown, max: number): string | undefined =>
	typeof v === 'string' && v.length > 0 ? Array.from(v).slice(0, max).join('') : undefined;

/** PATCH で受けた style を検証して正規化する。不正なら null */
export function sanitizeStyle(input: unknown): NotificationStyle | null {
	if (input == null || typeof input !== 'object' || Array.isArray(input)) return null;
	const o = input as Record<string, unknown>;
	const title = TITLES.includes(o.title as never) ? o.title as NotificationStyle['title'] : null;
	const detail = DETAILS.includes(o.detail as never) ? o.detail as NotificationStyle['detail'] : null;
	if (title == null || detail == null || typeof o.stripName !== 'boolean') return null;
	const style: NotificationStyle = { title, detail, stripName: o.stripName };
	const serverName = shortText(o.serverName, 64);
	if (serverName) style.serverName = serverName;
	const serverShortName = shortText(o.serverShortName, 32);
	if (serverShortName) style.serverShortName = serverShortName;
	if (o.preferShortName === true) style.preferShortName = true;
	const accountName = shortText(o.accountName, 64);
	if (accountName) style.accountName = accountName;
	return style;
}

/** タイトルなどに出すサーバーの名前（略称優先の指定があり、略称があれば略称） */
export function serverLabel(style: NotificationStyle): string | undefined {
	if (style.preferShortName && style.serverShortName) return style.serverShortName;
	return style.serverName;
}

/** Misskey のカスタム絵文字コード（`:name:` / `:name@host:`）を取り除く */
export function stripEmojiCodes(text: string): string {
	return text.replace(/:[0-9A-Za-z_+-]+(?:@[0-9A-Za-z_.-]+)?:/g, '').replace(/\s{2,}/g, ' ').trim();
}
