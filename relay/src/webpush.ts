// WebPush（RFC 8291 / RFC 8188 aes128gcm）の購読鍵生成と復号。
// Misskey インスタンスが暗号化して送る通知ペイロードを、購読ごとの秘密鍵で復号する。
// WebCrypto のみで実装し、Cloudflare Workers と Node（テスト）の両方で動く。

export function b64urlEncode(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function b64urlDecode(input: string): Uint8Array {
	const s = input.replaceAll('-', '+').replaceAll('_', '/');
	const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

const te = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bits: number): Promise<Uint8Array> {
	const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
	const derived = await crypto.subtle.deriveBits(
		{ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource },
		key,
		bits,
	);
	return new Uint8Array(derived);
}

export interface SubscriptionKeys {
	/** 購読者（この中継）の秘密鍵。KV に保存する */
	privateJwk: JsonWebKey;
	/** Misskey の sw/register に渡す公開鍵（非圧縮点、base64url） */
	p256dh: string;
	/** 同じく sw/register に渡す認証シークレット（16 バイト、base64url） */
	auth: string;
}

export async function generateSubscriptionKeys(): Promise<SubscriptionKeys> {
	const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
	const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
	const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
	const auth = crypto.getRandomValues(new Uint8Array(16));
	return { privateJwk, p256dh: b64urlEncode(publicRaw), auth: b64urlEncode(auth) };
}

/** JWK（P-256 秘密鍵）から非圧縮公開点（0x04 || x || y）を作る */
function publicRawFromJwk(jwk: JsonWebKey): Uint8Array {
	if (jwk.x == null || jwk.y == null) throw new Error('invalid JWK: missing x/y');
	return concat(new Uint8Array([0x04]), b64urlDecode(jwk.x), b64urlDecode(jwk.y));
}

/** RFC 8291 単一レコード WebPush ペイロードの最大サイズ（16 KB） */
export const MAX_PUSH_BODY_BYTES = 16 * 1024;

/**
 * aes128gcm の WebPush メッセージ本文を復号する。
 * 本文はヘッダ（salt 16B | rs 4B | idlen 1B | keyid=送信者公開鍵 65B）+ 暗号文。
 * Misskey のペイロードは 1 レコードに収まる前提（rs 既定 4096）。
 */
export async function decryptWebPush(
	body: Uint8Array,
	privateJwk: JsonWebKey,
	authSecret: Uint8Array,
): Promise<Uint8Array> {
	if (body.length < 21) throw new Error('message too short');
	if (body.length > MAX_PUSH_BODY_BYTES) throw new Error('message too large');
	const salt = body.slice(0, 16);
	const recordSize = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
	if (recordSize < 18) throw new Error('invalid record size');
	const idlen = body[20];
	const senderPublic = body.slice(21, 21 + idlen);
	const ciphertext = body.slice(21 + idlen);
	if (senderPublic.length !== 65 || senderPublic[0] !== 0x04) throw new Error('invalid sender public key');
	if (ciphertext.length > recordSize) throw new Error('multi-record message is not supported');

	const privateKey = await crypto.subtle.importKey(
		'jwk', privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'],
	);
	const senderKey = await crypto.subtle.importKey(
		'raw', senderPublic as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
	);
	const ecdhSecret = new Uint8Array(
		await crypto.subtle.deriveBits({ name: 'ECDH', public: senderKey }, privateKey, 256),
	);

	// RFC 8291: IKM = HKDF(salt=auth, ikm=ecdh, info="WebPush: info" || 0x00 || ua_public || as_public, 32)
	const keyInfo = concat(te.encode('WebPush: info'), new Uint8Array([0]), publicRawFromJwk(privateJwk), senderPublic);
	const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 256);

	// RFC 8188: CEK / NONCE
	const cekBytes = await hkdf(salt, ikm, concat(te.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 128);
	const nonce = await hkdf(salt, ikm, concat(te.encode('Content-Encoding: nonce'), new Uint8Array([0])), 96);

	const cek = await crypto.subtle.importKey('raw', cekBytes as BufferSource, 'AES-GCM', false, ['decrypt']);
	const plainPadded = new Uint8Array(
		await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, cek, ciphertext as BufferSource),
	);

	// パディング除去: 最終レコードは plaintext || 0x02 || 0x00*n
	let end = plainPadded.length - 1;
	while (end >= 0 && plainPadded[end] === 0) end--;
	if (end < 0 || plainPadded[end] !== 0x02) throw new Error('invalid padding delimiter');
	return plainPadded.slice(0, end);
}
