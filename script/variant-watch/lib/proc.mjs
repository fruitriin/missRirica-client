// 子プロセスの起動（シェルを通さない。複合コマンドを書かない）。Plan 0010 項目 1。
// 長いコマンドの出力はログのファイルに書き、成否は終了コードと成果物で見る（`| tail` で終了コードを隠さない。Feedback.md）
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

/** pnpm・npx・git が入力を待たないための環境変数 */
export const NONINTERACTIVE_ENV = {
	CI: 'true',
	GIT_TERMINAL_PROMPT: '0',
	GIT_EDITOR: 'true',
	GIT_MERGE_AUTOEDIT: 'no',
	npm_config_yes: 'true',
	RIRICA_NONINTERACTIVE: '1',
};

/**
 * 短いコマンドを実行して出力を受け取る（失敗しても投げない）
 * @returns {{ status: number | null, stdout: string, stderr: string, ok: boolean }}
 */
export function run(cmd, args, { cwd, env, timeoutMs = 120_000, input } = {}) {
	const r = spawnSync(cmd, args, {
		cwd,
		env: { ...process.env, ...NONINTERACTIVE_ENV, ...env },
		encoding: 'utf-8',
		timeout: timeoutMs,
		maxBuffer: 64 * 1024 * 1024,
		input: input ?? '',
	});
	const stdout = r.stdout ?? '';
	const stderr = r.stderr ?? (r.error != null ? String(r.error.message) : '');
	return { status: r.status, stdout, stderr: r.error != null && stderr === '' ? String(r.error.message) : stderr, ok: r.status === 0 };
}

/**
 * 短いコマンドを実行して、標準出力をバイト列で受け取る（バイナリの中身を見るとき。失敗なら空）。先頭 maxBytes だけ使う
 * @returns {Buffer}
 */
export function runBuffer(cmd, args, { cwd, env, timeoutMs = 60_000, maxBytes = 64 * 1024 * 1024 } = {}) {
	const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...NONINTERACTIVE_ENV, ...env }, timeout: timeoutMs, maxBuffer: maxBytes, input: '' });
	return r.status === 0 && Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.alloc(0);
}

/** git を実行する（cwd のリポジトリ） */
export function git(cwd, args, opts = {}) {
	return run('git', args, { cwd, ...opts });
}

/** git の結果の 1 行目。失敗なら null */
export function gitLine(cwd, args) {
	const r = git(cwd, args);
	return r.ok ? r.stdout.trim().split('\n')[0] ?? '' : null;
}

/**
 * 長いコマンドを、出力をログのファイルに書きながら実行する（stdin は閉じる。入力を待たない）
 * @returns {Promise<{ status: number | null, signal: string | null, logPath: string, ms: number }>}
 */
export function runLogged(cmd, args, { cwd, env, logPath, timeoutMs = 60 * 60_000 }) {
	mkdirSync(dirname(logPath), { recursive: true });
	const fd = openSync(logPath, 'a');
	const started = Date.now();
	return new Promise((resolve) => {
		const child = spawn(cmd, args, {
			cwd,
			env: { ...process.env, ...NONINTERACTIVE_ENV, ...env },
			stdio: ['ignore', fd, fd],
		});
		const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
		child.on('error', () => { /* close で拾う */ });
		child.on('close', (status, signal) => {
			clearTimeout(timer);
			closeSync(fd);
			resolve({ status, signal, logPath, ms: Date.now() - started });
		});
	});
}

/** ログの末尾 n 行（失敗の報告に添える） */
export function tailOf(path, lines = 30) {
	try {
		return readFileSync(path, 'utf-8').split('\n').slice(-lines).join('\n');
	} catch {
		return '';
	}
}

/** ファイルの更新時刻（無ければ 0） */
export function mtimeOf(path) {
	try {
		return statSync(path).mtimeMs;
	} catch {
		return 0;
	}
}
