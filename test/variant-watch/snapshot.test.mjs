// 控え（origin/base-<flavor>）の作り直し: tarball の中身の確かめ・親のタグの選び方・1 コミットの base の作り方。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { candidateTags, checkEntries, deletionsFor, parseShortstat, parseTarVerboseLine, pickParent, snapshotSource, tarballSnapshot, tarballUrl, treeSnapshot } from '../../script/variant-watch/lib/snapshot.mjs';
import { referencedScriptFiles } from '../../script/variant-watch/lib/review.mjs';

test('tar の名前の確かめ: 絶対パス・..・.git・リンク・大文字小文字の重複を断り、fluent-emojis は取り込まない', () => {
	const ok = checkEntries([
		{ name: 'package.json', type: '-', size: 10 },
		{ name: 'packages/', type: 'd', size: 0 },
		{ name: './packages/a.ts', type: '-', size: 5 },
		{ name: 'fluent-emojis/.git', type: '-', size: 1 },
		{ name: 'fluent-emojis/dist/a.png', type: '-', size: 1 },
	]);
	assert.equal(ok.ok, true, ok.problems.join('\n'));
	assert.deepEqual(ok.files, ['package.json', 'packages/a.ts']);
	for (const bad of [
		{ name: '/etc/passwd', type: '-', size: 1 },
		{ name: 'a/../../x', type: '-', size: 1 },
		{ name: 'packages/.git/config', type: '-', size: 1 },
		{ name: 'packages/.GIT/hooks/x', type: '-', size: 1 },
		{ name: 'link', type: 'l', size: 0 },
		{ name: 'hard', type: 'h', size: 0 },
		{ name: 'a\\b', type: '-', size: 1 },
		{ name: 'a\nb', type: '-', size: 1 },
		{ name: 'C:/x', type: '-', size: 1 },
	]) {
		assert.equal(checkEntries([bad]).ok, false, JSON.stringify(bad));
	}
	assert.equal(checkEntries([{ name: 'README.md', type: '-', size: 1 }, { name: 'readme.md', type: '-', size: 1 }]).ok, false, '大文字小文字だけ違う');
	assert.equal(checkEntries([{ name: 'a', type: '-', size: 10 }], { maxUnpackedBytes: 5 }).ok, false, '大きすぎる');
	assert.equal(checkEntries([{ name: 'a', type: '-', size: NaN }]).ok, false, '大きさを読めない（コードレビュー M8）');
	assert.equal(checkEntries([{ name: 'a', type: '-', size: 1 }, { name: 'b', type: '-', size: 1 }], { maxEntries: 1 }).ok, false, '件数');
});

test('tar -tv の行（bsdtar・GNU tar）', () => {
	assert.deepEqual(parseTarVerboseLine('-rw-rw-r--  0 misskey 1002     2830 Oct 24 22:14 .coderabbit.yaml'), { type: '-', size: 2830 });
	assert.deepEqual(parseTarVerboseLine('lrwxr-xr-x  0 a b 0 Oct 24 22:14 x -> /etc'), { type: 'l', size: 0 });
	assert.deepEqual(parseTarVerboseLine('-rw-r--r-- user/group 1234 2026-12-24 15:14 a.txt'), { type: '-', size: 1234 });
});

test('親の候補: 同じ年月のタグ（試験版を含む）と、その前の最新の正式版', () => {
	const tags = ['2026.11.1', '2026.12.0', '2026.12.0-beta.1', '2026.12.1-alpha.0', '2026.12.1-beta.4', '2026.12.1-rc.0', '2026.12.2', '4.17.0', 'v1'];
	assert.deepEqual(candidateTags(tags, '2026.12.1-ltn.29309'), ['2026.12.0', '2026.12.1-alpha.0', '2026.12.1-beta.4', '2026.12.1-rc.0']);
	assert.deepEqual(candidateTags(tags, '2026.12.0-ltn.29225'), ['2026.11.1', '2026.12.0', '2026.12.0-beta.1']);
	assert.deepEqual(candidateTags(tags, 'not-a-version'), []);
	assert.equal(pickParent([{ tag: 'a', tree: 't', changed: 5 }, { tag: 'b', tree: 't', changed: 3 }, { tag: 'c', tree: 't', changed: 3 }, { tag: 'd', tree: null }]).tag, 'c', '同じなら新しいほう');
	assert.equal(pickParent([{ tag: 'd', tree: null }]), null);
	assert.equal(parseShortstat(' 1098 files changed, 63969 insertions(+), 8345 deletions(-)'), 1098);
	assert.equal(parseShortstat(' 1 file changed, 1 insertion(+)'), 1);
});

test('消すもの: packages/ の下で tarball に無いファイル。*ignore と .vscode は本家のまま残す', () => {
	assert.deepEqual(deletionsFor(['packages/a.ts', 'packages/b.ts', 'packages/.gitignore', 'packages/x/.eslintignore', 'packages/x/.vscode/s.json', '.github/w.yml', 'README.md'], ['packages/a.ts']), ['packages/b.ts']);
});

test('snapshot の指定と URL の形', () => {
	assert.deepEqual(snapshotSource({ snapshot: { from: 'tarball', host: 'live-theater.net' } }, { flavor: 'ltn', base: 'origin/base-ltn', servers: [{ host: 'live-theater.net' }] }), { ok: true, source: { from: 'tarball', host: 'live-theater.net' } });
	assert.equal(snapshotSource({ snapshot: { from: 'tarball', host: 'live-theater.net' } }, { flavor: 'ltn', base: 'origin/base-ltn', servers: [{ host: 'other.example' }] }).ok, false, '版の不一致のサーバーと取得元が違う');
	assert.equal(snapshotSource({ snapshot: { from: 'tarball', host: 'evil/x' } }, { flavor: 'ltn', base: 'b' }).ok, false);
	assert.deepEqual(snapshotSource({ snapshot: { from: 'tree', remote: 'type4ny', branch: 'develop' } }, { flavor: 'type4ny', base: 'origin/base-type4ny' }), { ok: true, source: { from: 'tree', remote: 'type4ny', branch: 'develop' } });
	assert.equal(snapshotSource({ snapshot: { from: 'tree', remote: 'type4ny', branch: '../x' } }, { flavor: 't', base: 'b' }).ok, false);
	assert.match(snapshotSource({}, { flavor: 'x', base: 'origin/base-x' }).note, /snapshot の取得元が無い/);
	assert.equal(tarballUrl('live-theater.net', '2026.12.1-ltn.29309'), 'https://live-theater.net/tarball/misskey-2026.12.1-ltn.29309.tar.gz');
	assert.throws(() => tarballUrl('live-theater.net', '../x'));
	assert.throws(() => tarballUrl('a.example/path', '1'));
});

test('scripts が実行するファイル（node ./build.js など）を拾う', () => {
	assert.deepEqual(referencedScriptFiles('packages/misskey-games/package.json', 'node ./build.js'), ['packages/misskey-games/build.js']);
	assert.deepEqual(referencedScriptFiles('package.json', 'pnpm x && node scripts/build-pre.mjs && node --max-old-space-size=4096 ./scripts/b.mjs'), ['scripts/build-pre.mjs', 'scripts/b.mjs']);
	assert.deepEqual(referencedScriptFiles('packages/a/package.json', 'node ../../../etc/x.js'), []);
	assert.deepEqual(referencedScriptFiles('package.json', 'vite build'), []);
});

// ---------------------------------------------------------------- 実際の git と tarball で

/** ustar の tar を作る（テスト用。type '0' 通常のファイル・'2' シンボリックリンク） */
function makeTar(entries) {
	const blocks = [];
	for (const e of entries) {
		const h = Buffer.alloc(512);
		const data = Buffer.from(e.data ?? '');
		h.write(e.name, 0, 100, 'utf-8');
		h.write('0000644\0', 100);
		h.write('0000000\0', 108);
		h.write('0000000\0', 116);
		h.write(`${(e.type === '2' ? 0 : data.length).toString(8).padStart(11, '0')}\0`, 124);
		h.write('00000000000\0', 136);
		h.write('        ', 148);
		h.write(e.type ?? '0', 156);
		if (e.link) h.write(e.link, 157, 100);
		h.write('ustar\0', 257);
		h.write('00', 263);
		let sum = 0;
		for (const b of h) sum += b;
		h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
		blocks.push(h);
		if (e.type !== '2') {
			blocks.push(data);
			const pad = (512 - (data.length % 512)) % 512;
			if (pad > 0) blocks.push(Buffer.alloc(pad));
		}
	}
	blocks.push(Buffer.alloc(1024));
	return gzipSync(Buffer.concat(blocks));
}

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };

/** 本家（bare。タグ 2026.12.0・2026.12.1-rc.0 と develop）と、それを upstream にした misskey/ */
function fixture() {
	const root = mkdtempSync(join(tmpdir(), 'vw-snap-'));
	const up = join(root, 'up');
	const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf-8', env: ENV }).trim();
	mkdirSync(up);
	g(up, 'init', '-q', '-b', 'develop');
	const write = (dir, path, text) => {
		mkdirSync(join(dir, path, '..'), { recursive: true });
		writeFileSync(join(dir, path), text);
	};
	write(up, 'package.json', JSON.stringify({ name: 'misskey', version: '2026.12.0' }));
	write(up, 'packages/frontend/a.ts', 'a1\n');
	write(up, 'packages/frontend/gone.ts', 'x\n');
	write(up, 'packages/frontend/.gitignore', 'node_modules\n');
	write(up, '.github/workflows/w.yml', 'on: push\n');
	g(up, 'add', '-A');
	g(up, 'commit', '-q', '-m', '2026.12.0');
	g(up, 'tag', '2026.12.0');
	write(up, 'package.json', JSON.stringify({ name: 'misskey', version: '2026.12.1-rc.0' }));
	write(up, 'packages/frontend/a.ts', 'a2\n');
	g(up, 'add', '-A');
	g(up, 'commit', '-q', '-m', 'rc.0');
	g(up, 'tag', '2026.12.1-rc.0');
	const misskey = join(root, 'misskey');
	g(root, 'clone', '-q', '--no-tags', '-o', 'upstream', up, misskey);
	g(misskey, 'fetch', '-q', 'upstream', '+refs/heads/develop:refs/remotes/upstream/develop');
	return { root, up, misskey, g, write };
}

const serve = (buf) => async () => ({ status: 200, headers: new globalThis.Headers({ 'content-length': String(buf.length) }), body: (async function* () { yield buf; })() });

test('tarballSnapshot: 差分の一番小さいタグを親に、tarball の中身を重ねた 1 コミットを作る（packages/ の消えたファイルは消し、*ignore と .github は残す）', async () => {
	const { root, misskey, g } = fixture();
	try {
		const tar = makeTar([
			{ name: 'package.json', data: JSON.stringify({ name: 'misskey', version: '2026.12.1-ltn.1' }) },
			{ name: 'packages/frontend/a.ts', data: 'a2\n' },
			{ name: 'packages/frontend/ltn.ts', data: 'ltn\n' },
			{ name: 'fluent-emojis/.git', data: 'gitdir: x' },
		]);
		const r = await tarballSnapshot({ misskey, workDir: join(root, 'work'), host: 'example.test', version: '2026.12.1-ltn.1', flavor: 'x', date: '2026-12-25T00:00:00Z', fetchImpl: serve(tar) });
		assert.equal(r.ok, true, r.error);
		assert.equal(r.parentTag, '2026.12.1-rc.0');
		assert.equal(g(misskey, 'rev-parse', `${r.sha}^1`), g(misskey, 'rev-parse', '2026.12.1-rc.0^{commit}'));
		const files = g(misskey, 'ls-tree', '-r', '--name-only', r.sha).split('\n');
		assert.deepEqual(files.sort(), ['.github/workflows/w.yml', 'package.json', 'packages/frontend/.gitignore', 'packages/frontend/a.ts', 'packages/frontend/ltn.ts'].sort());
		assert.equal(existsSync(join(root, 'work', 'src')), false, '展開した中身は消す');
		assert.ok(existsSync(join(root, 'work', 'source.tar.gz')), 'tarball は記録に残す');
		// 同じ tarball で作り直すと、前の控えをそのまま使う
		const again = await tarballSnapshot({ misskey, workDir: join(root, 'work2'), host: 'example.test', version: '2026.12.1-ltn.1', flavor: 'x', existingSha: r.sha, date: '2026-12-26T00:00:00Z', fetchImpl: serve(tar) });
		assert.equal(again.reused, true);
		assert.equal(again.sha, r.sha);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('tarballSnapshot: 想定外の中身（..・シンボリックリンク・.git・版の違い）は取り込まず unsafe で返す', async () => {
	const { root, misskey } = fixture();
	try {
		const cases = [
			[{ name: 'package.json', data: '{"version":"2026.12.1-ltn.1"}' }, { name: '../escape.txt', data: 'x' }],
			[{ name: 'package.json', data: '{"version":"2026.12.1-ltn.1"}' }, { name: 'packages/link', type: '2', link: '/etc/passwd' }],
			[{ name: 'package.json', data: '{"version":"2026.12.1-ltn.1"}' }, { name: 'packages/.git/config', data: '[core]' }],
			[{ name: 'package.json', data: '{"version":"2026.12.1-ltn.9"}' }],
		];
		let i = 0;
		for (const entries of cases) {
			const r = await tarballSnapshot({ misskey, workDir: join(root, `bad${i++}`), host: 'example.test', version: '2026.12.1-ltn.1', flavor: 'x', date: '2026-12-25T00:00:00Z', fetchImpl: serve(makeTar(entries)) });
			assert.equal(r.ok, false, JSON.stringify(entries.map((e) => e.name)));
			assert.equal(r.unsafe, true, r.error);
		}
		assert.equal(existsSync(join(root, 'escape.txt')), false);
		const redirect = await tarballSnapshot({ misskey, workDir: join(root, 'redir'), host: 'example.test', version: '2026.12.1-ltn.1', flavor: 'x', date: 'x', fetchImpl: async () => ({ status: 302, headers: new globalThis.Headers() }) });
		assert.equal(redirect.ok, false, 'リダイレクトは辿らない');
		assert.match(redirect.error, /HTTP 302/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('treeSnapshot: fork のブランチの先頭のツリーを、本家との共通の祖先の上に 1 コミットで載せる（履歴は持ち込まない）', () => {
	const { root, up, misskey, g, write } = fixture();
	try {
		const fork = join(root, 'fork');
		g(root, 'clone', '-q', up, fork);
		write(fork, 'secret.txt', 'token\n');
		g(fork, 'add', '-A');
		g(fork, 'commit', '-q', '-m', 'secret');
		g(fork, 'rm', '-q', 'secret.txt');
		write(fork, 'packages/frontend/t4.ts', 't4\n');
		g(fork, 'add', '-A');
		g(fork, 'commit', '-q', '-m', 'fork');
		g(misskey, 'remote', 'add', 'type4ny', fork);
		const r = treeSnapshot({ misskey, remote: 'type4ny', branch: 'develop', flavor: 'type4ny', date: '2026-12-25T00:00:00Z' });
		assert.equal(r.ok, true, r.error);
		assert.equal(g(misskey, 'rev-parse', `${r.sha}^{tree}`), g(misskey, 'rev-parse', 'refs/remotes/type4ny/develop^{tree}'));
		assert.equal(g(misskey, 'rev-parse', `${r.sha}^1`), g(misskey, 'rev-parse', 'refs/remotes/upstream/develop'));
		assert.equal(g(misskey, 'rev-list', '--count', `${r.sha}`), '3', '本家の 2 コミット＋控えの 1 コミット（fork の履歴は入らない）');
		assert.equal(treeSnapshot({ misskey, remote: 'type4ny', branch: 'develop', flavor: 'type4ny', existingSha: r.sha, date: 'x' }).reused, true);
		assert.equal(treeSnapshot({ misskey, remote: 'nothere', branch: 'develop', flavor: 'x', date: 'x' }).ok, false);
		assert.ok(readFileSync(join(misskey, '.git', 'config'), 'utf-8').includes('type4ny'));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
