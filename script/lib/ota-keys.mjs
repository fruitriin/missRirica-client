// ライブアップデートの公開鍵の指紋（Plan 0017）。ota-keygen / ota-publish と fastlane のガードで同じ計算をする:
// PEM から空白（改行を含む）をすべて取り除いた文字列の sha256（hex）
import { createHash } from 'node:crypto';

export function publicKeyFingerprint(pem) {
	return createHash('sha256').update(String(pem).replace(/\s+/g, '')).digest('hex');
}
