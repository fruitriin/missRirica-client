// Workers Logs（observability）に出す行（2.0.4）。OTA を取り込めない端末の調査で、更新サーバーの過去のログが無かったため有効にした。
//
// 方針: 個人に結び付く値をログに出さない。
//   - wrangler.jsonc で invocation_logs を切ってあるので、リクエストの URL・ヘッダ・接続元（IP・地域）は自動では残らない
//   - ここで出すのは許可した項目（ALLOWED）の値だけ。管理 API のトークン（Authorization）・リクエストの本文・端末の識別子は項目に無い
//   - 値は空白と = を含まない短い文字列にそろえる（ログの検索で key=value として扱えるように。長い値は切る）
// /check・/manifest に来る値（platform・ストアの版・ビルド番号・channel・OTA の版名・variant 名）は、アプリの版の情報で端末を特定しない

const ALLOWED = [
	'platform',
	'native',
	'build',
	'channel',
	'current',
	'method',
	'path',
	'kind',
	'version',
	'result',
	'reason',
	'status',
	'variants',
	'langs',
	'files',
	'bytes',
	'sha',
	'error',
] as const;

export type LogField = (typeof ALLOWED)[number];
export type LogFields = Partial<Record<LogField, string | number | boolean | null | undefined | string[]>>;

const MAX_VALUE = 120;

function formatValue(value: string | number | boolean | string[]): string {
	const text = Array.isArray(value) ? value.join(',') : String(value);
	const clean = text.replace(/[\s=]+/g, '_');
	return clean.length > MAX_VALUE ? `${clean.slice(0, MAX_VALUE)}…` : clean;
}

/** `<event> key=value ...` の 1 行。許可していない項目・空の値は出さない */
export function logLine(event: string, fields: LogFields = {}): string {
	const parts = [event];
	for (const key of ALLOWED) {
		const value = fields[key];
		if (value == null || value === '') continue;
		parts.push(`${key}=${formatValue(value)}`);
	}
	return parts.join(' ');
}

/** 管理 API・公開 API のパスを、ログに出してよい形にする（値の入る部分は種類だけにする） */
export function logPath(pathname: string): string {
	const parts = pathname.split('/').filter((p) => p !== '');
	if (parts[0] === 'files') return '/files/:sha';
	if (parts[0] === 'admin') {
		const [, kind, a, b] = parts;
		if (kind === 'files') return a === 'missing' ? '/admin/files/missing' : '/admin/files/:key/:sha';
		if (kind === 'parts') return '/admin/parts/:sha';
		if (kind === 'releases') return a == null ? '/admin/releases' : b == null ? '/admin/releases/:version' : `/admin/releases/:version/${formatValue(b)}`;
		return `/admin/${formatValue(kind ?? '')}`;
	}
	return ['/check', '/manifest', '/health', '/capgo/updates'].includes(pathname) ? pathname : '/:other';
}
