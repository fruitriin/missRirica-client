// ライブアップデートの公開鍵の指紋（Plan 0017）。ota-keygen / ota-publish と fastlane のガードで同じ計算をする:
// PEM から空白（改行を含む）をすべて取り除いた文字列の sha256（hex）
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function publicKeyFingerprint(pem) {
	return createHash('sha256').update(String(pem).replace(/\s+/g, '')).digest('hex');
}

// ---- 既定の場所（2026-12-05） ---------------------------------------------------
// 環境変数を渡さなくても `node script/ota-publish.mjs ...` だけで配信できるように、管理 API のトークンと署名鍵を
// 既定の場所 ~/.keystores/missririca-ota/ から読む（許可のルールを `Bash(node script/ota-publish.mjs *)` だけにできる）。
// 値（トークンや鍵の中身）は出力しない。読む関数は fs を差し替えられるようにして node:test で確かめる
// （test/script/ota-keys.test.mjs）

/** 鍵とトークンの既定のディレクトリ（~/.keystores/missririca-ota） */
export function defaultOtaDir(home = homedir()) {
	return join(home, '.keystores', 'missririca-ota');
}

/**
 * 管理 API のトークン。環境変数 OTA_ADMIN_TOKEN、無ければ <dir>/admin-token（前後の空白・改行は落とす）。
 * どちらも無ければ null
 */
export function resolveAdminToken({ env = process.env, dir = defaultOtaDir(), exists = existsSync, readFile = readFileSync } = {}) {
	const fromEnv = env.OTA_ADMIN_TOKEN;
	if (fromEnv != null && fromEnv !== '') return fromEnv;
	const file = join(dir, 'admin-token');
	if (!exists(file)) return null;
	const token = String(readFile(file, 'utf-8')).trim();
	return token === '' ? null : token;
}

/**
 * 署名鍵のディレクトリ。--key-dir、OTA_KEY_DIR、既定のディレクトリ（ota-private.pem があるときだけ）の順。
 * どれも無ければ null
 */
export function resolveKeyDir({ flagValue, env = process.env, dir = defaultOtaDir(), exists = existsSync } = {}) {
	if (flagValue != null && flagValue !== '') return flagValue;
	if (env.OTA_KEY_DIR != null && env.OTA_KEY_DIR !== '') return env.OTA_KEY_DIR;
	return exists(join(dir, 'ota-private.pem')) ? dir : null;
}
