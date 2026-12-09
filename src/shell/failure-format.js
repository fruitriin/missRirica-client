// unhandledrejection / error の詳細整形（boot.js の画面や Sentry 報告用）。
// Error のスタック・DOMException・Event（IndexedDB の target.error 等）・cause 連鎖を読みやすく展開し、
// トークンらしいキーは伏せ字にする。

export function safeJson(value, max) {
	try {
		const seen = new WeakSet();
		return JSON.stringify(value, (k, v) => {
			if (typeof v === 'object' && v !== null) {
				if (seen.has(v)) return '[循環]';
				seen.add(v);
			}
			// トークンらしいキーは伏せる
			return /^(i|token|password|authorization)$/i.test(k) ? '[伏せ字]' : v;
		}).slice(0, max);
	} catch {
		return '[JSON にできない]';
	}
}

export function describeFailure(reason, depth = 0) {
	const indent = '  '.repeat(depth);
	try {
		if (reason === null || reason === undefined) return `${indent}${String(reason)}`;
		if (typeof reason !== 'object' && typeof reason !== 'function') {
			return `${indent}${typeof reason}: ${String(reason).slice(0, 500)}`;
		}
		const lines = [];
		// プロトタイプチェーン（独自のエラー型や DOMException を見分ける）
		const chain = [];
		for (let p = Object.getPrototypeOf(reason); p != null && chain.length < 6; p = Object.getPrototypeOf(p)) {
			chain.push(p.constructor?.name ?? '?');
		}
		lines.push(`${indent}型: ${chain.join(' → ')}`);
		// 列挙できないものも含めた自前のプロパティ（message・stack・code・cause・name など）
		const skip = new Set(['stack', 'cause', 'errors', 'target', 'currentTarget', 'srcElement', 'composedPath']);
		const props = [];
		for (const key of Object.getOwnPropertyNames(reason)) {
			if (skip.has(key)) continue;
			let value;
			try { value = reason[key]; } catch { value = '(読めない)'; }
			if (typeof value === 'function') continue;
			if (/^(i|token|password|authorization)$/i.test(key)) {
				props.push(`${key}=[伏せ字]`);
				continue;
			}
			const text = typeof value === 'object' && value !== null
				? `${value.constructor?.name ?? 'Object'} ${safeJson(value, 200)}`
				: String(value);
			props.push(`${key}=${text.slice(0, 300)}`);
		}
		// DOMException・Event はプロパティがプロトタイプ側にあるので主要なものを直接読む
		for (const key of ['name', 'message', 'code', 'type', 'id', 'kind', 'info']) {
			if (props.some((p) => p.startsWith(`${key}=`))) continue;
			let value;
			try { value = reason[key]; } catch { continue; }
			if (value !== undefined && typeof value !== 'function' && typeof value !== 'object') props.push(`${key}=${String(value).slice(0, 300)}`);
		}
		if (props.length > 0) lines.push(`${indent}${props.join(' | ')}`);
		if (typeof reason.stack === 'string') {
			lines.push(reason.stack.split('\n').slice(0, 12).map((l) => `${indent}  ${l.trim()}`).join('\n'));
		}
		// Event（IndexedDB の失敗など）: 対象の状態と中のエラー
		if (typeof Event !== 'undefined' && reason instanceof Event) {
			const t = reason.target;
			if (t != null) {
				const info = [`対象=${t.constructor?.name ?? '?'}`];
				for (const key of ['readyState', 'mode', 'result']) {
					try { if (t[key] !== undefined && typeof t[key] !== 'object') info.push(`${key}=${t[key]}`); } catch { /* 読めない */ }
				}
				try { if (t.source?.name) info.push(`source=${t.source.name}`); } catch { /* 読めない */ }
				try { if (t.transaction?.db?.name) info.push(`db=${t.transaction.db.name}`); } catch { /* 読めない */ }
				try { if (t.db?.name) info.push(`db=${t.db.name}`); } catch { /* 読めない */ }
				try { if (t.objectStoreNames) info.push(`stores=${[...t.objectStoreNames].join(',')}`); } catch { /* 読めない */ }
				lines.push(`${indent}${info.join(' ')}`);
				let inner = null;
				try { inner = t.error; } catch { /* 読めない */ }
				if (inner != null && depth < 3) lines.push(`${indent}中のエラー:\n${describeFailure(inner, depth + 1)}`);
			}
		}
		// 原因の連鎖（cause）と AggregateError
		if (depth < 3) {
			if (reason.cause !== undefined) lines.push(`${indent}原因(cause):\n${describeFailure(reason.cause, depth + 1)}`);
			if (Array.isArray(reason.errors)) {
				reason.errors.slice(0, 4).forEach((e, i) => lines.push(`${indent}errors[${i}]:\n${describeFailure(e, depth + 1)}`));
			}
		}
		return lines.join('\n');
	} catch (error) {
		return `${indent}${String(reason)}（解析に失敗: ${String(error)}）`;
	}
}
