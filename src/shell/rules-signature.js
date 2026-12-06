/* global TextEncoder */
// variant の判定の規則（variantRules）の署名を確かめる（Plan 0019）。
// 更新サーバーの /check の応答には署名が無いので、規則だけは ota-publish.mjs が OTA の署名鍵で署名して catalog.signedRules に載せる。
// シェルは同梱の公開鍵（ririca-assets.json の rulesPublicKey。capacitor.config.json の publicKey を SPKI にしたもの）で確かめ、
// 通ったときだけ同梱より新しい規則として使う。規則で選べるのは署名済みの版に入っている variant だけなので、
// 古い署名付きの規則を繰り返し送られても、選ぶ画面が古くなるだけで済む
//
// 署名の形式: RSASSA-PKCS1-v1_5 / SHA-256。body は規則の配列を JSON にした文字列そのもの（並べ直さずに確かめる）

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

function base64ToBytes(text) {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/**
 * catalog.signedRules（{ keyId, body, sig }）を確かめ、通れば規則の配列を返す。通らなければ null。
 * @param {unknown} signed
 * @param {string} spkiBase64 公開鍵（SPKI の DER を base64 にしたもの）
 * @param {SubtleCrypto | undefined} subtle 無ければ（安全でない文脈など）確かめられないので null
 */
export async function verifySignedRules(signed, spkiBase64, subtle = globalThis.crypto?.subtle) {
	if (subtle == null || typeof spkiBase64 !== 'string' || spkiBase64 === '') return null;
	if (signed == null || typeof signed !== 'object') return null;
	const { body, sig } = /** @type {{ body?: unknown, sig?: unknown }} */ (signed);
	if (typeof body !== 'string' || typeof sig !== 'string' || body.length > 200_000) return null;
	try {
		const key = await subtle.importKey('spki', base64ToBytes(spkiBase64), ALGORITHM, false, ['verify']);
		const ok = await subtle.verify(ALGORITHM, key, base64ToBytes(sig), new TextEncoder().encode(body));
		if (!ok) return null;
		const rules = JSON.parse(body);
		return Array.isArray(rules) ? rules : null;
	} catch {
		return null;
	}
}
