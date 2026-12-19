// 報告・Slack・コミットメッセージに外から来た文字列（サーバーの版・host・Sentry の題・git や Sentry のエラー文）を載せるときの整形（純関数）。
// 制御文字と、Slack で意味を持つ <>@ を除き、長さを制限する。エラー文の URL は伏せる（トークン入りの URL や、内部の場所を出さない）

// 制御文字（改行・タブを含む）と、見た目を入れ替える書式の文字。正規表現に制御文字を書くと lint の no-control-regex に当たるので、コードポイントで判定する
function isControl(cp) {
	return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029 || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069);
}

function stripControl(s) {
	let out = '';
	for (const ch of s) out += isControl(ch.codePointAt(0)) ? ' ' : ch;
	return out;
}

/** 外から来た 1 つの値（版・host など）を、1 行の安全な文字列にする */
export function safeText(value, max = 120) {
	const s = stripControl(String(value ?? '')).replace(/[<>@`]/g, '').replace(/\s+/g, ' ').trim();
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** エラー文の URL を伏せる（スキームつき・git の scp 形式とも） */
export function maskUrls(value) {
	return String(value ?? '')
		.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, '[URL]')
		.replace(/\b[\w.-]+@[\w.-]+:[\w./~-]+/g, '[URL]');
}

/** エラー文を報告に載せる形にする */
export function safeError(value, max = 300) {
	return safeText(maskUrls(value), max);
}
