// variant の判定の規則の署名（Plan 0019）。ota-publish が node:crypto で署名し、シェルが WebCrypto で確かめる組み合わせを試す。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { signRules, spkiBase64FromPem } from '../../script/lib/rules-signing.mjs';
import { verifySignedRules } from '../../src/shell/rules-signature.js';

// capgo の鍵と同じ形（RSA 2048・公開鍵は PKCS#1 の PEM）
function keyPair() {
	return generateKeyPairSync('rsa', {
		modulusLength: 2048,
		publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
		privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
	});
}

const RULES = [{ match: 'MISTEMS', variant: 'mistems' }, { match: '-nijimiss', variant: 'nijimiss' }];

test('正しい署名なら規則を返す', async () => {
	const { publicKey, privateKey } = keyPair();
	const signed = signRules(RULES, privateKey, 'test-key');
	assert.equal(signed.keyId, 'test-key');
	assert.deepEqual(await verifySignedRules(signed, spkiBase64FromPem(publicKey)), RULES);
});

test('中身を書き換えた・別の鍵で署名した・形が壊れているときは null', async () => {
	const { publicKey, privateKey } = keyPair();
	const other = keyPair();
	const spki = spkiBase64FromPem(publicKey);
	const signed = signRules(RULES, privateKey, 'k');
	assert.equal(await verifySignedRules({ ...signed, body: signed.body.replace('mistems', 'io') }, spki), null);
	assert.equal(await verifySignedRules(signRules(RULES, other.privateKey, 'k'), spki), null);
	assert.equal(await verifySignedRules({ ...signed, sig: '!!!' }, spki), null);
	assert.equal(await verifySignedRules(null, spki), null);
	assert.equal(await verifySignedRules({ body: 1, sig: signed.sig }, spki), null);
	assert.equal(await verifySignedRules(signed, ''), null);
	assert.equal(await verifySignedRules(signed, 'not-a-key'), null);
});

test('配列でない中身は署名が正しくても使わない', async () => {
	const { publicKey, privateKey } = keyPair();
	const signed = signRules({ match: 'x' }, privateKey, 'k');
	assert.equal(await verifySignedRules(signed, spkiBase64FromPem(publicKey)), null);
});

test('crypto.subtle の無い環境では確かめずに null', async () => {
	const { publicKey, privateKey } = keyPair();
	const signed = signRules(RULES, privateKey, 'k');
	assert.equal(await verifySignedRules(signed, spkiBase64FromPem(publicKey), null), null);
});
