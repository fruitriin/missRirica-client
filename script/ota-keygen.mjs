// ライブアップデート（Plan 0017）の署名鍵を作る。
// 使い方: node script/ota-keygen.mjs <出力先ディレクトリ> [--key-id <名前>]
//
// 作るもの（出力先はリポジトリの外。秘密鍵はコミットしない）:
//   ota-private.pem … 署名用の秘密鍵（RSA-2048、PKCS#1）。配信のスクリプト（ota-publish.mjs）だけが使う
//   ota-public.pem  … 公開鍵（PKCS#1、-----BEGIN RSA PUBLIC KEY-----）。capacitor.config.json の
//                     plugins.CapacitorUpdater.publicKey に入れる（アプリに同梱される）
//   ota-session.json … 配るファイルの暗号化に使う AES-128 の鍵と IV（{ keyId, aesKeyHex, ivHex }）
//
// AES の鍵を版ごとに変えないのは、R2 に置く暗号文を内容アドレス（平文の sha256）で版をまたいで使い回すため。
// 暗号化の目的は改ざんの検出（@capgo/capacitor-updater 9 は公開鍵を設定すると暗号化も必須になる）で、
// 秘匿ではない（AES の鍵は公開鍵で読める形で session_key に入って配られる）。
// 鍵を作り直したら keyId を変える。R2 の置き場（files/<keyId>/<sha256>）が分かれ、前の鍵の暗号文と混ざらない

import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { publicKeyFingerprint } from './lib/ota-keys.mjs';

const { values, positionals } = parseArgs({
	options: { 'key-id': { type: 'string' } },
	allowPositionals: true,
	strict: true,
});
const outDir = positionals[0];
const keyId = values['key-id'] ?? `k${new Date().toISOString().slice(0, 10).replaceAll('-', '')}`;
if (outDir == null) {
	console.error('使い方: node script/ota-keygen.mjs <出力先ディレクトリ> [--key-id <名前>]');
	process.exit(1);
}
if (!/^[a-z0-9-]{1,32}$/.test(keyId)) {
	console.error(`keyId は英小文字・数字・ハイフンで 32 文字以内にしてください: ${keyId}`);
	process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const privatePath = join(outDir, 'ota-private.pem');
if (existsSync(privatePath)) {
	console.error(`${privatePath} はすでにあります。作り直すときは消してから実行してください（keyId も変えること）`);
	process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
	modulusLength: 2048,
	publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
	privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});
writeFileSync(privatePath, privateKey, { mode: 0o600 });
writeFileSync(join(outDir, 'ota-public.pem'), publicKey);
writeFileSync(join(outDir, 'ota-session.json'), JSON.stringify({
	keyId,
	aesKeyHex: randomBytes(16).toString('hex'),
	ivHex: randomBytes(16).toString('hex'),
}, null, '\t'), { mode: 0o600 });

console.log(`鍵を作りました（keyId: ${keyId}）: ${outDir}`);
console.log('capacitor.config.json の plugins.CapacitorUpdater.publicKey に入れる値（JSON の文字列）:');
console.log(JSON.stringify(publicKey));
console.log(`公開鍵の指紋: ${publicKeyFingerprint(publicKey)}`);
console.log('本番の鍵なら、この指紋を script/ota-release-keys.json の fingerprints に足してください（開発用の鍵は足さない）');
