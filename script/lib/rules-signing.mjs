// variant の判定の規則の署名（Plan 0019）。ota-publish.mjs が署名し、build-shell.mjs が公開鍵をシェル向けの形にする。
// 確かめる側はシェルの src/shell/rules-signature.js（WebCrypto の RSASSA-PKCS1-v1_5 / SHA-256）
/* global Buffer */
import { createPublicKey, sign } from 'node:crypto';

/** 規則に署名して catalog.signedRules の形にする。body は JSON の文字列そのもの（確かめる側は並べ直さない） */
export function signRules(rules, privateKeyPem, keyId) {
	const body = JSON.stringify(rules ?? []);
	const sig = sign('sha256', Buffer.from(body, 'utf-8'), privateKeyPem).toString('base64');
	return { keyId, body, sig };
}

/** capacitor.config.json の publicKey（PKCS#1 の PEM）を、WebCrypto が読める SPKI の DER の base64 にする */
export function spkiBase64FromPem(publicKeyPem) {
	return createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' }).toString('base64');
}
