// System Message のトーストの控え（2026-12-06 オーナー依頼）。トーストはすぐ消えるので、
// Riricaメニューの「システムメッセージ」タブであとから読めるよう localStorage に残す。
// キーは ririca: 接頭辞なので、サーバーごとのプロファイルの退避・復元の対象外になり、切り替えをまたいで残る

export const SYSTEM_MESSAGES_KEY = 'ririca:systemMessages';
export const SYSTEM_MESSAGES_MAX = 100;
// 同じ文面が続けて出たとき（描き直しなど）は、この間隔のうちなら 1 件にまとめる
const DUPLICATE_WINDOW_MS = 10_000;

/** 新しい順の控え。各件は { at: エポックミリ秒, body, version?, log? }（log: 'variants' はフォーク・バージョンの更新ログへ移る印） */
export function loadSystemMessages(storage) {
	try {
		const list = JSON.parse(storage.getItem(SYSTEM_MESSAGES_KEY) ?? '[]');
		return Array.isArray(list) ? list.filter((m) => m != null && typeof m.body === 'string' && Number.isFinite(m.at)) : [];
	} catch {
		return [];
	}
}

/**
 * 控えに 1 件足す。version を渡すと、その版のチェンジログへ移れる印になる（アプリの更新の知らせ）。
 * log に 'variants' を渡すと、アプリのチェンジログではなくフォーク・バージョンの更新ログへ移る（Plan 0024）。
 * 保存できなくても（容量超過など）トーストは出せるので、例外は外に出さない
 */
export function recordSystemMessage(storage, body, { version, log } = {}, now = Date.now()) {
	if (typeof body !== 'string' || body === '') return;
	const list = loadSystemMessages(storage);
	const latest = list[0];
	if (latest != null && latest.body === body && now - latest.at < DUPLICATE_WINDOW_MS) return;
	const message = { at: now, body };
	if (typeof version === 'string' && version !== '') message.version = version;
	if (log === 'variants') message.log = 'variants';
	list.unshift(message);
	try {
		storage.setItem(SYSTEM_MESSAGES_KEY, JSON.stringify(list.slice(0, SYSTEM_MESSAGES_MAX)));
	} catch { /* 控えが残せなくてもトーストは出す */ }
}
