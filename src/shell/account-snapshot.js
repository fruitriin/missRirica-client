// 台帳（ririca:accounts）の entry.account と、frontend が持つ localStorage の `account` のすり合わせ
// （2026-12-06、起動時に一瞬出る幻の未読バッジ ❶ の修正）。
//
// 台帳の entry.account はログイン時の /api/i の応答で、以後は更新されていなかった。bootApp が起動のたびに
// それで localStorage の `account` を上書きするため、ログイン時に未読が 1 件あると、frontend が /api/i を
// 取り直すまでの間、毎回 ❶ が出ていた。
// - 起動時: 今の localStorage の `account` が同じアカウントなら、それを土台にしてトークンだけ台帳の値にする
// - シェルの起動の最初: 前回ブートしたアカウントの最新の状態を、台帳の entry.account に書き戻す
// トークンは常に台帳を正とする（ネイティブのトークンを、frontend が持つトークンで格下げしない）。
// 画面に依存しない判断はここに置き、node --test で確かめる（test/shell/account-snapshot.test.mjs）。

/** localStorage の `account` の文字列を読む。壊れている・アカウントの形でなければ null */
export function parseStoredAccount(raw) {
	if (typeof raw !== 'string') return null;
	try {
		const parsed = JSON.parse(raw);
		if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
		if (typeof parsed.id !== 'string') return null;
		return parsed;
	} catch {
		return null;
	}
}

/**
 * bootApp が localStorage の `account` に書く値を決める。
 * 今の値（プロファイルの入れ替えのあと）が同じアカウントなら、それを土台にしてトークンだけ台帳の値にする。
 * 別のアカウント（同じサーバーの別アカウント・別のサーバー）や読めない値なら、従来どおり台帳の値を使う。
 * @param {object} ledgerAccount 台帳の entry.account（token を持つ）
 * @param {string | null} currentRaw localStorage.getItem('account')
 */
export function accountForBoot(ledgerAccount, currentRaw) {
	const current = parseStoredAccount(currentRaw);
	if (current == null || current.id !== ledgerAccount.id) return ledgerAccount;
	return { ...ledgerAccount, ...current, token: ledgerAccount.token };
}

/**
 * 前回ブートしたアカウントの最新の状態（localStorage の `account`）を、台帳の entry.account に書き戻す値を返す。
 * 書き戻さないときは null。
 * - 書き戻すのは、ブートの印（ririca:expectAccountId）が entry.id と一致し、`account` の id も一致するときだけ
 * - トークンは台帳の値を残す
 * - 中身が変わらなければ null（台帳の書き込みと共有シートへの写しを省く）
 * @param {object} entry 台帳の entry
 * @param {string | null} currentRaw localStorage.getItem('account')
 * @param {string | null} expectedId localStorage.getItem('ririca:expectAccountId')
 */
export function accountForLedger(entry, currentRaw, expectedId) {
	if (entry == null || expectedId == null || entry.id !== expectedId) return null;
	const current = parseStoredAccount(currentRaw);
	if (current == null || current.id !== entry.account?.id) return null;
	const next = { ...entry.account, ...current, token: entry.account.token };
	if (JSON.stringify(next) === JSON.stringify(entry.account)) return null;
	return next;
}
