// `cap sync` の後処理。
// Capacitor CLI 7.6.x は CapApp-SPM/Package.swift を swift-tools-version 5.9 で
// 再生成しつつ、deployment target 18 由来の `.iOS(.v18)` を書き込む。
// `.v18` は tools 6.0 以降でしか使えないため、そのままでは SPM 解決が
// 「'v18' is unavailable」で失敗する。sync のたびに tools version を 6.0 に直す。

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'App', 'CapApp-SPM', 'Package.swift');
const before = readFileSync(pkgPath, 'utf-8');
const after = before.replace('// swift-tools-version: 5.9', '// swift-tools-version: 6.0');

if (after !== before) {
	writeFileSync(pkgPath, after);
	console.log('CapApp-SPM/Package.swift の swift-tools-version を 6.0 に修正しました');
}
