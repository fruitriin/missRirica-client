// テスト用の R2 と KV の模擬（index.ts が使う範囲だけ）
import type { Env } from '../src/types';

export function fakeKv() {
	const store = new Map<string, string>();
	return {
		store,
		async get(key: string, type?: string) {
			const v = store.get(key);
			if (v == null) return null;
			return type === 'json' ? JSON.parse(v) : v;
		},
		async put(key: string, value: string) {
			store.set(key, value);
		},
	};
}

export function fakeR2() {
	const store = new Map<string, Uint8Array>();
	const toBytes = async (v: unknown): Promise<Uint8Array> => {
		if (v instanceof Uint8Array) return v;
		if (v instanceof ArrayBuffer) return new Uint8Array(v);
		if (typeof v === 'string') return new TextEncoder().encode(v);
		if (v instanceof ReadableStream) {
			const reader = v.getReader();
			const chunks: Uint8Array[] = [];
			let total = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
				chunks.push(bytes);
				total += bytes.byteLength;
			}
			const out = new Uint8Array(total);
			let offset = 0;
			for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
			return out;
		}
		throw new Error('unsupported');
	};
	const object = (key: string, data: Uint8Array) => ({
		key,
		size: data.byteLength,
		body: new ReadableStream<Uint8Array>({
			start(controller) {
				// 断片のつなぎ目を確かめるため、2 回に分けて流す
				const mid = Math.floor(data.byteLength / 2);
				if (mid > 0) controller.enqueue(data.slice(0, mid));
				controller.enqueue(data.slice(mid));
				controller.close();
			},
		}),
	});
	return {
		store,
		async get(key: string) {
			const data = store.get(key);
			return data == null ? null : object(key, data);
		},
		async head(key: string) {
			const data = store.get(key);
			return data == null ? null : { key, size: data.byteLength };
		},
		async put(key: string, value: unknown) {
			store.set(key, await toBytes(value));
		},
		async list({ prefix, cursor, limit }: { prefix: string; cursor?: string; limit?: number }) {
			const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
			const start = cursor == null ? 0 : Number(cursor);
			const end = start + (limit ?? 1000);
			return {
				objects: keys.slice(start, end).map((key) => ({ key })),
				truncated: end < keys.length,
				cursor: String(end),
			};
		},
	};
}

export function fakeEnv(adminToken = 'test-admin-token-0123456789abcdefghij') {
	const kv = fakeKv();
	const r2 = fakeR2();
	const env = { UPDATER: kv, BUCKET: r2, ADMIN_TOKEN: adminToken } as unknown as Env;
	return { env, kv, r2, adminToken };
}
