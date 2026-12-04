#!/usr/bin/env node
/* global process, Buffer, console */
// [spike] Plan 0017 項目 1: manifest 方式のバンドルに署名と暗号化を付ける（@capgo/capacitor-updater 9 の形式）。
// 本実装ではない（spike/live-update ブランチのみ）。
//
// 使い方: node spike/sign-bundle.mjs <workDir> <元のバンドル名> <新しいバンドル名> <秘密鍵 .capgo_key_v2> [ios|android] [--forge <別の秘密鍵>]
//   bundles/<元>.json を読み、bundles/<新>.json に sessionKey・AES 鍵・全エントリの署名つき file_hash を書く。
//   --forge を付けると、overrides のファイルの file_hash だけ別の鍵で署名する（改ざんの検出の確認用）
//
// 形式（node_modules/@capgo/capacitor-updater/ios/Sources/CapacitorUpdaterPlugin/CryptoCipher.swift と RSA.swift から読んだもの）:
//   - 鍵: RSA-2048。公開鍵は PKCS#1 PEM（-----BEGIN RSA PUBLIC KEY-----）でアプリの設定 publicKey に入れる
//   - session_key: base64(IV 16 バイト) + ':' + base64(privateEncrypt(秘密鍵, AES-128 の鍵 16 バイト))。PKCS#1 v1.5（type 1）
//   - file_hash: hex(privateEncrypt(秘密鍵, sha256(平文) || sha256(暗号文)))  … 64 バイトの payload、256 バイトの署名
//   - 配るファイル: AES-128-CBC（PKCS#7）で暗号化したもの。アプリは暗号文の sha256 を先に照合してから復号し、平文の sha256 も照合する
import { createCipheriv, createHash, privateEncrypt, randomBytes, constants } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const [workDir, srcName, dstName, keyPath, platformArg, forgeFlag, forgeKeyPath] = process.argv.slice(2);
const platform = platformArg ?? 'ios';
const publicDir = platform === 'android'
	? join(repoRoot, 'android', 'app', 'src', 'main', 'assets', 'public')
	: join(repoRoot, 'ios', 'App', 'App', 'public');
const privateKey = readFileSync(keyPath, 'utf8');
const forgeKey = forgeFlag === '--forge' ? readFileSync(forgeKeyPath, 'utf8') : null;

const sha256 = (buf) => createHash('sha256').update(buf).digest();
const sign = (key, payload) => privateEncrypt({ key, padding: constants.RSA_PKCS1_PADDING }, payload).toString('hex');

const aesKey = randomBytes(16);
const iv = randomBytes(16);
const encrypt = (buf) => {
	const c = createCipheriv('aes-128-cbc', aesKey, iv);
	return Buffer.concat([c.update(buf), c.final()]);
};

const src = JSON.parse(readFileSync(join(workDir, 'bundles', `${srcName}.json`), 'utf8'));
const files = {};
const walk = (d) => {
	for (const e of readdirSync(d, { withFileTypes: true })) {
		const full = join(d, e.name);
		if (e.isDirectory()) walk(full);
		else if (e.isFile() && e.name !== 'ota-builtin-hashes.json') files[relative(publicDir, full).split(sep).join('/')] = full;
	}
};
walk(publicDir);

const t0 = Date.now();
const signedHashes = {};
let n = 0;
for (const path of new Set([...Object.keys(files), ...Object.keys(src.overrides ?? {})])) {
	const plain = src.overrides?.[path] != null ? Buffer.from(src.overrides[path]) : readFileSync(files[path]);
	const payload = Buffer.concat([sha256(plain), sha256(encrypt(plain))]);
	const key = forgeKey && src.overrides?.[path] != null ? forgeKey : privateKey;
	signedHashes[path] = sign(key, payload);
	n += 1;
}
const sessionKey = `${iv.toString('base64')}:${privateEncrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, aesKey).toString('base64')}`;
const out = {
	...src,
	sessionKey,
	// 仮サーバーが配るときに暗号化するための鍵（scratchpad にだけ置く。コミットしない）
	aesKeyHex: aesKey.toString('hex'),
	ivHex: iv.toString('hex'),
	signedHashes,
};
writeFileSync(join(workDir, 'bundles', `${dstName}.json`), JSON.stringify(out));
console.log(`signed ${n} entries in ${Date.now() - t0} ms -> bundles/${dstName}.json${forgeKey ? ' (overrides forged with another key)' : ''}`);
if (!existsSync(join(publicDir, 'ota-builtin-hashes.json'))) console.warn('warning: ota-builtin-hashes.json がない');
