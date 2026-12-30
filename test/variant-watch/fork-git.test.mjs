// variant-watch の fork の ref の選び方（fork-git.mjs）を、手元に作った git リポジトリで確かめる。ネットワークには触らない。実行: npm test
// 12-30 MISSRIRICA-9C・9D・9Q: n-kaiwai.work の repositoryUrl は /tree/2026.12.1-narikiri.2 だが、kokoisan/misskey-narikiri では
// 2026.12.1-narikiri.1〜.6 はタグで、ブランチは main だけ。/tree/<ref> を branch として fetch して「couldn't find remote ref」で落ちていた
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeBase, ensureForkRemote, fetchForIntegration, pickForkRef, remotes } from '../../script/variant-watch/lib/fork-git.mjs';
import { git, gitLine } from '../../script/variant-watch/lib/proc.mjs';

// ensureForkRemote・fetchForIntegration は process.env で git を動かすので、利用者の git の設定に左右されないようにする
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
const ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

function sh(dir, args) {
	const r = git(dir, args, { env: ENV });
	assert.ok(r.ok, `git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
}

function commit(dir, file, text) {
	writeFileSync(join(dir, file), text);
	sh(dir, ['add', file]);
	sh(dir, ['commit', '-q', '-m', text]);
	return sh(dir, ['rev-parse', 'HEAD']);
}

/** fork（main と narikiri のタグ .2・.6）・本家（develop）・misskey/ に当たる手元のリポジトリを作る */
function setup() {
	const root = mkdtempSync(join(tmpdir(), 'vw-fork-git-'));
	const fork = join(root, 'fork');
	const up = join(root, 'up');
	const misskey = join(root, 'misskey');
	for (const d of [fork, up, misskey]) sh(root, ['init', '-q', '-b', d === up ? 'develop' : 'main', d]);
	commit(up, 'LICENSE', 'GNU AFFERO GENERAL PUBLIC LICENSE');
	commit(fork, 'LICENSE', 'GNU AFFERO GENERAL PUBLIC LICENSE');
	const v2 = commit(fork, 'v', '2026.12.1-narikiri.2');
	sh(fork, ['tag', '-a', '-m', 'v2', '2026.12.1-narikiri.2']); // 注釈付きのタグ（ls-remote に ^{} の行が出る）
	const v6 = commit(fork, 'v', '2026.12.1-narikiri.6');
	sh(fork, ['tag', '2026.12.1-narikiri.6']);
	commit(fork, 'v', 'main の先');
	commit(misskey, 'README', 'x');
	sh(misskey, ['remote', 'add', 'origin', up]);
	sh(misskey, ['remote', 'add', 'upstream', up]);
	return { root, fork, misskey, v2, v6, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('pickForkRef: /tree/<ref> がブランチならそのまま、無ければタグを探し、サーバーの版と同じ名前のタグを優先する', () => {
	const refs = { heads: ['main', 'release'], tags: ['2026.12.1-narikiri.2', '2026.12.1-narikiri.6'] };
	assert.deepEqual(pickForkRef(refs, { treeRef: 'main', serverVersion: '2026.12.1-narikiri.6' }), { ok: true, kind: 'branch', name: 'main' });
	assert.deepEqual(pickForkRef(refs, { treeRef: '2026.12.1-narikiri.2', serverVersion: '2026.12.1-narikiri.6' }), { ok: true, kind: 'tag', name: '2026.12.1-narikiri.6' });
	assert.deepEqual(pickForkRef(refs, { treeRef: '2026.12.1-narikiri.2', serverVersion: '2026.12.1-narikiri.9' }), { ok: true, kind: 'tag', name: '2026.12.1-narikiri.2' });
	// サーバーの版の末尾のコミットのハッシュは外して探す
	assert.deepEqual(pickForkRef(refs, { treeRef: '2026.12.1-narikiri.2', serverVersion: '2026.12.1-narikiri.6-0123abcdef' }), { ok: true, kind: 'tag', name: '2026.12.1-narikiri.6' });
	assert.equal(pickForkRef(refs, { treeRef: 'gone', serverVersion: '2026.12.1-narikiri.9' }).ok, false);
	// fork にコピーされた本家のタグ（試験版を含む）は、サーバーの版から引かない。/tree/<ref> のタグに進む
	const copied = { heads: ['main'], tags: ['2026.12.0', '2026.12.1-beta.3', 'jiskey_2026.12.0', 'fork-v1'] };
	assert.deepEqual(pickForkRef(copied, { treeRef: 'jiskey_2026.12.0', serverVersion: '2026.12.0' }), { ok: true, kind: 'tag', name: 'jiskey_2026.12.0' });
	assert.deepEqual(pickForkRef(copied, { treeRef: 'fork-v1', serverVersion: '2026.12.1-beta.3' }), { ok: true, kind: 'tag', name: 'fork-v1' });
	assert.deepEqual(pickForkRef(copied, { treeRef: 'jiskey_2026.12.0', serverVersion: '2026.12.0-0123abcdef' }), { ok: true, kind: 'tag', name: 'jiskey_2026.12.0' });
});

test('12-30 narikiri: /tree/<タグ> の fork は、サーバーの版と同じ名前のタグを base にして取ってくる', (t) => {
	const s = setup();
	t.after(s.cleanup);
	const r = ensureForkRemote(s.misskey, { name: 'narikiri', url: s.fork, branch: '2026.12.1-narikiri.2', serverVersion: '2026.12.1-narikiri.6' });
	assert.equal(r.ok, true, r.error);
	assert.equal(r.tag, '2026.12.1-narikiri.6');
	assert.equal(r.base, '2026.12.1-narikiri.6', 'script/flavors.json の base はタグの名前だけ（azkey と同じ書き方）');
	assert.equal(r.remote, 'narikiri');
	const info = { ...describeBase(r.base, new Set(remotes(s.misskey).keys())), remote: r.remote };
	assert.equal(info.kind, 'tag');
	const fetched = fetchForIntegration(s.misskey, info);
	assert.equal(fetched.ok, true, fetched.error);
	assert.equal(fetched.sha, s.v6);
	assert.equal(gitLine(s.misskey, ['rev-parse', 'refs/tags/2026.12.1-narikiri.6^{commit}']), s.v6, 'タグは refs/tags に取る');
});

test('12-30 narikiri: サーバーの版のタグが無ければ /tree/<タグ> のタグ、ブランチならブランチ、どちらにも無ければ止める', (t) => {
	const s = setup();
	t.after(s.cleanup);
	const old = ensureForkRemote(s.misskey, { name: 'narikiri', url: s.fork, branch: '2026.12.1-narikiri.2', serverVersion: '2026.12.1-narikiri.9' });
	assert.equal(old.ok, true, old.error);
	assert.equal(old.base, '2026.12.1-narikiri.2');
	const fetched = fetchForIntegration(s.misskey, { ...describeBase(old.base, new Set(remotes(s.misskey).keys())), remote: old.remote });
	assert.equal(fetched.ok, true, fetched.error);
	assert.equal(fetched.sha, s.v2, '注釈付きのタグもコミットまでたどる');

	const branch = ensureForkRemote(s.misskey, { name: 'narikiri', url: s.fork, branch: 'main', serverVersion: '2026.12.1-narikiri.6' });
	assert.equal(branch.ok, true, branch.error);
	assert.equal(branch.tag, undefined);
	assert.equal(branch.base, 'narikiri/main', '/tree/<ブランチ> は今までどおりブランチ');

	const gone = ensureForkRemote(s.misskey, { name: 'narikiri', url: s.fork, branch: 'nothing-here', serverVersion: '2026.12.1-narikiri.9' });
	assert.equal(gone.ok, false);
	assert.match(gone.error, /nothing-here/);
});

test('fork のタグが本家のタグの形（2026.12.1・2026.12.1-beta.3 など）や FETCH_HEAD なら base にしない', (t) => {
	const s = setup();
	t.after(s.cleanup);
	for (const name of ['2026.12.1', '2026.12.1-beta.3']) sh(s.fork, ['tag', name]);
	sh(s.fork, ['update-ref', 'refs/tags/FETCH_HEAD', 'HEAD']); // git tag では作れない名前も、fork の持ち主は置ける
	for (const name of ['2026.12.1', '2026.12.1-beta.3']) {
		const r = ensureForkRemote(s.misskey, { name: 'narikiri', url: s.fork, branch: name, serverVersion: name });
		assert.equal(r.ok, false, name);
		assert.match(r.error, /本家のタグ/);
	}
	const head = ensureForkRemote(s.misskey, { name: 'narikiri', url: s.fork, branch: 'FETCH_HEAD', serverVersion: null });
	assert.equal(head.ok, false);
	assert.match(head.error, /形が想定外/);
});

test('fork のブランチ・タグを読めないとき（通信の失敗）は、やり直せる失敗として返す', (t) => {
	const s = setup();
	t.after(s.cleanup);
	const r = ensureForkRemote(s.misskey, { name: 'gone', url: join(s.root, 'no-such-repo'), branch: 'main', serverVersion: null });
	assert.equal(r.ok, false);
	assert.equal(r.transient, true);
});
