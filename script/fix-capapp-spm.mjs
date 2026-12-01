// `cap sync` の後処理。
// Capacitor CLI 7.6.x は CapApp-SPM/Package.swift を swift-tools-version 5.9 で
// 再生成しつつ、deployment target 18 由来の `.iOS(.v18)` を書き込む。
// `.v18` は tools 6.0 以降でしか使えないため、そのままでは SPM 解決が
// 「'v18' is unavailable」で失敗する。sync のたびに tools version を 6.0 に直す。
// 注意: `cap sync` を直接実行するとこの修正が当たらない。`npm run sync` を使うこと。

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'App', 'CapApp-SPM', 'Package.swift');

if (!existsSync(pkgPath)) {
	console.log('CapApp-SPM/Package.swift が無いため何もしません（iOS プラットフォーム未追加）');
	process.exit(0);
}

const before = readFileSync(pkgPath, 'utf-8');
const after = before.replace(
	/^\/\/ swift-tools-version:\s*5\.(9|10)\s*$/m,
	'// swift-tools-version: 6.0',
);

if (after !== before) {
	writeFileSync(pkgPath, after);
	console.log('CapApp-SPM/Package.swift の swift-tools-version を 6.0 に修正しました');
}

// .v18 以上を使っているのに tools が 6.0 未満のままなら、SPM 解決は確実に失敗する。
// ここで気づけるように fail loudly にする
const current = readFileSync(pkgPath, 'utf-8');
const toolsMatch = current.match(/^\/\/ swift-tools-version:\s*(\d+)/m);
const needsV18 = /\.iOS\(\.v1[89]\)|\.iOS\(\.v2\d\)/.test(current);
if (needsV18 && toolsMatch && Number(toolsMatch[1]) < 6) {
	console.error('Package.swift が .v18 以上を使っているのに swift-tools-version が 6.0 未満です。手で確認してください。');
	process.exit(1);
}
