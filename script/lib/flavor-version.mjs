#!/usr/bin/env node
// variant の版を、統合のときに fork の名乗りに合わせて付け直す（script/flavors.json の versionFromCommitCount）。
//
// fork によっては、サーバーのビルドで package.json の version を書き換えて名乗る（hanami は
// `<本家の版>-hanami.<git rev-list --count HEAD>+<短い SHA>`）。ソースの package.json には数が入っていないので、
// そのまま統合すると作った版がサーバーと揃わず、シェルが版の不一致を知らせ続ける。
// そこで ririca-統合.sh の版の付与（「Version updated to:」のコミット）の直前に、base のコミット数から版を作る。
// 版は統合のたびに作り直すので、force push される ririca-main-<flavor> に古い数が残らない。
//
// flavors.json の指定:
//   "versionFromCommitCount": { "format": "{core}-hanami.{count}" }
//   {base}  = base のコミットの package.json の version（統合の時点の version。機能ブランチは version を変えない）
//   {core}  = {base} から試験版の接尾辞（-beta.0 など、最初の - から後）を外した x.y.z。hanami の CI（docker.yml の Stamp package version）は
//             `sub("^(?<core>\\d+\\.\\d+\\.\\d+)(-.*)?$"; "\(.core)-hanami.…")` で接尾辞を外して名乗る（2026-12-24、2026.12.1-beta.0 → 2026.12.1-hanami.30063）
//   {count} = base のコミット（fork のソース側。統合で積んだ ririca のコミットは数えない）の `git rev-list --count`
// サーバーの `+<短い SHA>` は付けない（シェルの normalizeServerVersion が `+<16 進>` を外して比べるので、付けなくても揃う）。
// 統合スクリプトがこのあとに `-ririca.N` を付ける。
//
// 使い方（misskey/ の中で実行する。ririca-統合.sh が呼ぶ）:
//   node ../script/lib/flavor-version.mjs --flavor <flavor> --version <package.json の version> --base <base の ref>
// 指定の無い flavor（と flavor なし）では --version をそのまま出す。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,99}$/;

/**
 * flavors.json の指定から版を作る（純関数）。指定が無ければ baseVersion をそのまま返す
 * @param {{ format?: string } | null | undefined} spec
 * @param {{ baseVersion: string, count?: number | null }} input
 * @returns {string}
 */
export function versionFromSpec(spec, { baseVersion, count = null }) {
	if (spec == null) return baseVersion;
	const format = spec.format;
	if (typeof format !== 'string' || !format.includes('{count}')) throw new Error('versionFromCommitCount.format に {count} が無い');
	if (typeof baseVersion !== 'string' || !SAFE_VERSION_RE.test(baseVersion)) throw new Error(`base の version の形が想定外（${baseVersion}）`);
	if (!Number.isInteger(count) || count <= 0) throw new Error(`コミット数が想定外（${count}）`);
	const core = /^(\d+\.\d+\.\d+)(-.*)?$/.exec(baseVersion)?.[1];
	if (format.includes('{core}') && core == null) throw new Error(`base の version から x.y.z を取れない（${baseVersion}）`);
	const out = format.replaceAll('{base}', baseVersion).replaceAll('{core}', core ?? '').replaceAll('{count}', String(count));
	if (/[{}]/.test(out)) throw new Error(`format に知らない差し込み口がある（${format}）`);
	if (!SAFE_VERSION_RE.test(out)) throw new Error(`作った版の形が想定外（${out}）`);
	return out;
}

/** flavors.json から flavor の versionFromCommitCount を読む（無ければ null） */
export function readVersionSpec(flavorsPath, flavor) {
	if (!flavor) return null;
	const data = JSON.parse(readFileSync(flavorsPath, 'utf-8'));
	return data.flavors.find((f) => f.flavor === flavor)?.versionFromCommitCount ?? null;
}

function parseArgs(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const key = argv[i];
		if (!['--flavor', '--version', '--base', '--flavors'].includes(key)) throw new Error(`不明な引数: ${key}`);
		out[key.slice(2)] = argv[++i] ?? '';
	}
	return out;
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	if (!args.version) throw new Error('--version が要る');
	const flavorsPath = args.flavors || join(dirname(dirname(fileURLToPath(import.meta.url))), 'flavors.json');
	const spec = readVersionSpec(flavorsPath, args.flavor);
	if (spec == null) {
		process.stdout.write(`${args.version}\n`);
		return;
	}
	if (!args.base) throw new Error('--base が要る（コミット数を数える base の ref）');
	const count = Number(execFileSync('git', ['rev-list', '--count', `${args.base}^{commit}`], { encoding: 'utf-8' }).trim());
	const version = versionFromSpec(spec, { baseVersion: args.version, count });
	process.stderr.write(`[${args.flavor}] 版を ${args.base} のコミット数（${count}）から付け直す: ${args.version} → ${version}\n`);
	process.stdout.write(`${version}\n`);
}

if (process.argv[1] != null && fileURLToPath(import.meta.url) === process.argv[1]) {
	try {
		main();
	} catch (e) {
		process.stderr.write(`flavor-version: ${e.message}\n`);
		process.exit(1);
	}
}
