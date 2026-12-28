// Sentry の Debug ID（Plan 0028 項目 4）。variant の JS とソースマップの組に、中身から決めた ID を入れる。
//
// 入れ方は sentry CLI（npm の sentry 0.51。`sentry sourcemap inject`）と同じ形にそろえる:
//   - ID は sha256(<JS の中身> + "\0" + <マップの中身>) から作る UUID（v4 の形）。中身が同じなら毎回同じ ID になり、
//     変わっていない variant の端末が取り直すことはない
//   - JS には登録の snippet（`e._sentryDebugIds[<Error の stack>]="<ID>"`）と `//# debugId=<ID>` を入れ、マップには debug_id / debugId を入れる
//   - CLI の upload は、snippet と `//# debugId=` がそろっている JS を書き換えずに、その ID で上げる（入れ直さない）
// CLI と違うところ: snippet は JS の先頭ではなく末尾に足す。先頭に足すとマップの行が 1 つずれるので、build-shell の
//   `/vite/` → `/vite/<flavor>/` の書き換え（scripts/lib/sourcemap-shift.mjs）や locale inliner の再現と食い違わないよう、
//   既存の行・列を一切動かさない位置にする。snippet は `/vite/` を含まないので、build-shell の書き換えの対象にもならない
// 実行時の対応: @sentry/core の prepareEvent が、integration（rewriteFrames）より前にフレームのファイル名から debug_id を付け、
//   integration のあとで debug_meta.images に書き換え後のファイル名（app:///vite/<flavor>/...）と一緒に載せる
//   （@sentry/core 10.76 の utils/prepareEvent.js の applyDebugIds・applyDebugMeta）。統合の順序は関係しない

import { createHash } from 'node:crypto';

const ID_RE = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const COMMENT_RE = new RegExp(`//# debugId=(${ID_RE})(?![0-9a-fA-F-])`);

/**
 * 中身から決める Debug ID（sentry CLI 0.51 の injectDebugId と同じ作り方）。
 * flavor を渡し、JS が `/vite/` を含むときは flavor も混ぜる。build-shell がこの JS を `/vite/<flavor>/` に書き換えるので、
 * 書き換え前に中身が同じ JS でも、配るファイルとマップは variant ごとに違う。ID を同じにすると Sentry がどちらか一方のマップを使い、列がずれる
 */
export function debugIdFor(jsText, mapText, flavor = null) {
	const salt = flavor != null && jsText.includes('/vite/') ? `\0${flavor}` : '';
	const h = createHash('sha256').update(`${jsText}\0${mapText}${salt}`).digest('hex');
	const variant = ['8', '9', 'a', 'b'][h.substring(16, 17).charCodeAt(0) % 4];
	return `${h.substring(0, 8)}-${h.substring(8, 12)}-4${h.substring(13, 16)}-${variant}${h.substring(17, 20)}-${h.substring(20, 32)}`.toLowerCase();
}

/** 実行時に ID を登録する snippet（sentry CLI と同じ中身） */
export function debugIdSnippet(id) {
	return `;!function(){try{var e="undefined"!=typeof window?window:"undefined"!=typeof global?global:"undefined"!=typeof globalThis?globalThis:"undefined"!=typeof self?self:{},n=(new e.Error).stack;n&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[n]="${id}",e._sentryDebugIdIdentifier="sentry-dbid-${id}")}catch(e){}}();`;
}

/** JS に入っている Debug ID（`//# debugId=` のコメント）。無ければ null */
export function existingDebugId(jsText) {
	return COMMENT_RE.exec(jsText)?.[1]?.toLowerCase() ?? null;
}

/**
 * JS とマップの組に Debug ID を入れる（純関数）。すでに入っていれば JS は変えず、マップの debug_id だけをそろえる
 * @param {string} jsText
 * @param {string} mapText マップのファイルの中身（JSON）
 * @param {{ flavor?: string | null }} [opts] variant の名前（debugIdFor の説明）
 * @returns {{ js: string, map: string, id: string, changed: boolean }}
 */
export function injectDebugId(jsText, mapText, { flavor = null } = {}) {
	const map = JSON.parse(mapText);
	const present = existingDebugId(jsText);
	if (present != null && jsText.includes(`_sentryDebugIds[n]="${present}"`)) {
		if (map.debug_id === present && map.debugId === present) return { js: jsText, map: mapText, id: present, changed: false };
		return { js: jsText, map: JSON.stringify({ ...map, debug_id: present, debugId: present }), id: present, changed: true };
	}
	if (present != null) throw new Error(`debugId のコメントはあるが登録の snippet が無い（${present}）`);
	const id = debugIdFor(jsText, mapText, flavor);
	const sep = jsText.endsWith('\n') ? '' : '\n';
	const js = `${jsText}${sep}${debugIdSnippet(id)}\n//# debugId=${id}\n`;
	return { js, map: JSON.stringify({ ...map, debug_id: id, debugId: id }), id, changed: true };
}
