// RFC 8291 Appendix A のテストベクタで復号を検証する。
import { describe, expect, it } from 'vitest';
import { b64urlDecode, b64urlEncode, decryptWebPush, generateSubscriptionKeys } from '../src/webpush';

// RFC 8291 Appendix A の値（購読者 = ua、送信者 = as）
const UA_PRIVATE_D = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH_SECRET = 'BTBZMqHH6r4Tts7J_aSIgg';
const MESSAGE =
	'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
const PLAINTEXT = 'When I grow up, I want to be a watermelon';

function uaPrivateJwk(): JsonWebKey {
	const pub = b64urlDecode(UA_PUBLIC);
	return {
		kty: 'EC',
		crv: 'P-256',
		d: UA_PRIVATE_D,
		x: b64urlEncode(pub.slice(1, 33)),
		y: b64urlEncode(pub.slice(33, 65)),
	};
}

describe('decryptWebPush', () => {
	it('RFC 8291 のテストベクタを復号できる', async () => {
		const plain = await decryptWebPush(b64urlDecode(MESSAGE), uaPrivateJwk(), b64urlDecode(AUTH_SECRET));
		expect(new TextDecoder().decode(plain)).toBe(PLAINTEXT);
	});

	it('認証シークレットが違うと失敗する', async () => {
		const wrongAuth = b64urlDecode('AAAAAAAAAAAAAAAAAAAAAA');
		await expect(decryptWebPush(b64urlDecode(MESSAGE), uaPrivateJwk(), wrongAuth)).rejects.toThrow();
	});

	it('本文が改ざんされていると失敗する', async () => {
		const tampered = b64urlDecode(MESSAGE);
		tampered[tampered.length - 1] ^= 0xff;
		await expect(decryptWebPush(tampered, uaPrivateJwk(), b64urlDecode(AUTH_SECRET))).rejects.toThrow();
	});

	it('16KB を超える本文と 18 未満の recordSize を拒む', async () => {
		const oversized = new Uint8Array(16 * 1024 + 1);
		await expect(decryptWebPush(oversized, uaPrivateJwk(), b64urlDecode(AUTH_SECRET))).rejects.toThrow('message too large');
		const badRs = b64urlDecode(MESSAGE);
		new DataView(badRs.buffer, badRs.byteOffset + 16, 4).setUint32(0, 17);
		await expect(decryptWebPush(badRs, uaPrivateJwk(), b64urlDecode(AUTH_SECRET))).rejects.toThrow('invalid record size');
	});
});

describe('generateSubscriptionKeys', () => {
	it('sw/register に渡せる形式の鍵を生成する', async () => {
		const keys = await generateSubscriptionKeys();
		const pub = b64urlDecode(keys.p256dh);
		expect(pub.length).toBe(65);
		expect(pub[0]).toBe(0x04);
		expect(b64urlDecode(keys.auth).length).toBe(16);
		expect(keys.privateJwk.crv).toBe('P-256');
		expect(typeof keys.privateJwk.d).toBe('string');
	});
});
