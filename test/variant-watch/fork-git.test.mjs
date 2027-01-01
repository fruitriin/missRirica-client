// variant-watch の fork の ref の選び方（fork-git.mjs）を、手元に作った git リポジトリで確かめる。ネットワークには触らない。実行: npm test
// 12-30 MISSRIRICA-9C・9D・9Q: n-kaiwai.work の repositoryUrl は /tree/2026.12.1-narikiri.2 だが、kokoisan/misskey-narikiri では
// 2026.12.1-narikiri.1〜.6 はタグで、ブランチは main だけ。/tree/<ref> を branch として fetch して「couldn't find remote ref」で落ちていた
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeBase, ensureForkRemote, fetchForIntegration, findServerTag, forkRemoteFor, parseLsRemoteTags, pickForkRef, pickTagByName, remotes, versionCandidateTags } from '../../script/variant-watch/lib/fork-git.mjs';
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

// ---------------------------------------------------------------- base がタグの variant の作り直し（2027-01-01）
// azkey（base は fork のタグ 2026.12.1-azk.1）で、サーバーが 2026.12.1-azk.2 になると「base がタグに固定されている」で止まっていた（20270101-131414）。
// サーバーの版に当たる fork のタグを探して base を替える

/** azkey に当たる fork（タグ .1・.2・本家のタグのコピー・名前が版と違うタグ）と、.1 を取ってある misskey/ を作る */
function setupTagFork() {
	const root = mkdtempSync(join(tmpdir(), 'vw-fork-tag-'));
	const fork = join(root, 'fork');
	const misskey = join(root, 'misskey');
	for (const d of [fork, misskey]) sh(root, ['init', '-q', '-b', 'main', d]);
	const pkg = (version) => commit(fork, 'package.json', JSON.stringify({ name: 'misskey', version }));
	const a1 = pkg('2026.12.1-azk.1');
	sh(fork, ['tag', '2026.12.1-azk.1']);
	const a2 = pkg('2026.12.1-azk.2');
	sh(fork, ['tag', '-a', '-m', 'azk.2', '2026.12.1-azk.2']); // 注釈付き
	sh(fork, ['tag', '2026.12.1']); // fork にコピーされた本家のタグ（同じ commit でも選ばない）
	const r3 = pkg('2026.12.3-azk.1');
	sh(fork, ['tag', 'release-2026.12.3']); // 名前が版と違う。package.json の version で選ぶ
	sh(fork, ['tag', 'release-2026.12.3-old', a2]); // 名前に年月を含むが version が違う
	pkg('main の先');
	commit(misskey, 'README', 'x');
	sh(misskey, ['remote', 'add', 'azkey', fork]);
	sh(misskey, ['fetch', '-q', '--no-tags', 'azkey', 'refs/tags/2026.12.1-azk.1:refs/tags/2026.12.1-azk.1']);
	return { root, fork, misskey, a1, a2, r3, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('2027-01-01 azkey: タグの一覧の読み方と、サーバーの版と同じ名前のタグの選び方（v の有無・末尾のハッシュ・本家のタグの形は選ばない）', () => {
	const sha = (c) => c.repeat(40);
	const tags = parseLsRemoteTags([
		`${sha('a')}\trefs/tags/2026.12.1-azk.1`,
		`${sha('b')}\trefs/tags/2026.12.1-azk.2`,
		`${sha('c')}\trefs/tags/2026.12.1-azk.2^{}`,
		`${sha('d')}\trefs/tags/v2026.12.2-azk.1`,
		`${sha('e')}\trefs/tags/2026.12.1`,
		`${sha('f')}\trefs/heads/main`,
	].join('\n'));
	assert.equal(tags.get('2026.12.1-azk.2'), sha('c'), '注釈付きのタグは ^{} の commit');
	assert.equal(tags.has('main'), false);
	assert.deepEqual(pickTagByName(tags, '2026.12.1-azk.2'), { ok: true, name: '2026.12.1-azk.2', commit: sha('c') });
	assert.deepEqual(pickTagByName(tags, '2026.12.1-azk.2-0123abcdef'), { ok: true, name: '2026.12.1-azk.2', commit: sha('c') }, '末尾のハッシュは外して比べる');
	assert.deepEqual(pickTagByName(tags, '2026.12.2-azk.1'), { ok: true, name: 'v2026.12.2-azk.1', commit: sha('d') }, '先頭の v は揃える');
	assert.equal(pickTagByName(tags, '2026.12.1'), null, '本家のタグの形は選ばない');
	assert.equal(pickTagByName(tags, '2026.12.9-azk.1'), null);
	// 同じ版に当たるタグが別の commit を指すなら選ばない
	const two = new Map([['2026.12.4-azk.1', sha('a')], ['v2026.12.4-azk.1', sha('b')]]);
	assert.equal(pickTagByName(two, '2026.12.4-azk.1').ambiguous, true);
	const same = new Map([['v2026.12.4-azk.1', sha('a')], ['2026.12.4-azk.1', sha('a')]]);
	assert.deepEqual(pickTagByName(same, '2026.12.4-azk.1'), { ok: true, name: '2026.12.4-azk.1', commit: sha('a') }, '同じ commit ならサーバーの版と同じ名前');
	// version を比べる候補は、名前に年月の版を含むタグだけ
	assert.deepEqual(versionCandidateTags(new Map([['release-2026.12.3', sha('a')], ['other', sha('b')], ['2026.12.3', sha('c')]]), '2026.12.3-azk.1').names, ['release-2026.12.3']);
	assert.equal(versionCandidateTags(new Map(Array.from({ length: 31 }, (_, i) => [`x-2026.12.3-${i}`, sha('a')])), '2026.12.3-azk.1').tooMany, true);
});

test('2027-01-01 azkey: タグを取る remote は flavor と同じ名前のもの、無ければ代表のサーバーの repositoryUrl と同じ URL のもの', () => {
	const map = new Map([['origin', 'https://github.com/fruitriin/misskey4ririca.git'], ['moge', 'https://github.com/digitalsp/misskey-for-moge.git'], ['azkey', 'https://github.com/azuki774/azkey.git']]);
	assert.deepEqual(forkRemoteFor(map, { flavor: 'mogestudio', repositoryUrl: 'https://github.com/digitalsp/misskey-for-moge/tree/2026.10.0-mogestudio-v1.0.6' }), { remote: 'moge', url: 'https://github.com/digitalsp/misskey-for-moge.git' });
	assert.deepEqual(forkRemoteFor(map, { flavor: 'azkey', repositoryUrl: null }), { remote: 'azkey', url: 'https://github.com/azuki774/azkey.git' });
	// 共有の variant で、代表のサーバーが別の fork の URL を名乗っても、flavor と同じ名前の remote を使う
	assert.deepEqual(forkRemoteFor(map, { flavor: 'azkey', repositoryUrl: 'https://github.com/digitalsp/misskey-for-moge' }).remote, 'azkey');
	assert.equal(forkRemoteFor(map, { flavor: 'mogestudio', repositoryUrl: null }), null);
	assert.equal(forkRemoteFor(map, { flavor: 'origin', repositoryUrl: null }), null, 'origin・upstream は fork の remote にしない');
	assert.equal(forkRemoteFor(map, { flavor: 'x', repositoryUrl: 'https://github.com/fruitriin/misskey4ririca' }), null, 'URL が origin と同じでも使わない');
});

test('2027-01-01 hataskey: 名前に年月の版を含まないタグ（hata-14.0）は、今のタグと同じ形で数字の大きいタグを version の候補にする', () => {
	const sha = (c) => c.repeat(40);
	const tags = new Map([['hata-13.1', sha('a')], ['hata-14.0', sha('b')], ['hata-14.2', sha('c')], ['hata-14.2.3', sha('d')], ['hata-14.2.3-rc.1', sha('e')], ['other-15.0', sha('f')]]);
	assert.deepEqual(versionCandidateTags(tags, '2026.11.0-hata.14.2.3', { currentTag: 'hata-14.0' }).names, ['hata-14.2', 'hata-14.2.3']);
	const many = new Map(Array.from({ length: 15 }, (_, i) => [`hata-15.${i}`, sha('a')]));
	assert.equal(versionCandidateTags(many, '2026.11.0-hata.15.14', { currentTag: 'hata-14.0' }).names.length, 10, '新しいほうから 10 件');
	assert.ok(versionCandidateTags(many, '2026.11.0-hata.15.14', { currentTag: 'hata-14.0' }).names.includes('hata-15.14'));
});

test('2027-01-01 azkey: サーバーの版と同じ名前のタグがあれば、それを新しい base にする', (t) => {
	const s = setupTagFork();
	t.after(s.cleanup);
	const r = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.1-azk.2' });
	assert.deepEqual(r, { ok: true, tag: '2026.12.1-azk.2', commit: s.a2, by: 'name' });
	assert.equal(gitLine(s.misskey, ['rev-parse', '--verify', '--quiet', 'refs/tags/2026.12.1-azk.2']), null, '探すだけでは手元の ref を書かない（build の fetchForIntegration が refs/tags に取る）');
	assert.equal(describeBase(r.tag, new Set(remotes(s.misskey).keys())).kind, 'tag', '新しい base も fork のタグとして扱う');
});

test('2027-01-01 azkey: 同じ名前のタグが無ければ、package.json の version がサーバーの版と一致するタグを使う', (t) => {
	const s = setupTagFork();
	t.after(s.cleanup);
	const r = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.3-azk.1' });
	assert.deepEqual(r, { ok: true, tag: 'release-2026.12.3', commit: s.r3, by: 'version' });
	assert.equal(gitLine(s.misskey, ['rev-parse', '--verify', '--quiet', 'refs/tags/release-2026.12.3']), null, 'version を読むための fetch でも ref を書かない');
	// flavors.json の versionFromCommitCount があれば、統合と同じ付け方（flavor-version.mjs）の版で比べる（r3 はコミット 3 つ目）
	const counted = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.3-hanami.3', versionSpec: { format: '{core}-hanami.{count}' } });
	assert.deepEqual(counted, { ok: true, tag: 'release-2026.12.3', commit: s.r3, by: 'version' });
});

test('2027-01-01 azkey: サーバーの版に当たるタグが fork に無ければ確認が必要（既定のブランチには切り替えない）', (t) => {
	const s = setupTagFork();
	t.after(s.cleanup);
	const r = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.9-azk.1' });
	assert.equal(r.ok, false);
	assert.notEqual(r.transient, true);
	assert.match(r.error, /サーバーの版（2026\.12\.9-azk\.1）に当たるタグが fork（azkey）に無い/);
	// 今の base のタグが fork に無い（remote の取り違え・タグが消された）
	const gone = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.11.0-azk.9', serverVersion: '2026.12.1-azk.2' });
	assert.equal(gone.ok, false);
	assert.match(gone.error, /今の base のタグ 2026\.11\.0-azk\.9 が fork（azkey）に無い/);
	// 同じ版に当たるタグが別の commit を指す
	sh(s.fork, ['tag', 'v2026.12.1-azk.2', s.r3]);
	const two = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.1-azk.2' });
	assert.equal(two.ok, false);
	assert.match(two.error, /複数あり、別の commit を指す/);
	// version を比べる候補が多すぎる
	for (let i = 0; i < 31; i++) sh(s.fork, ['tag', `x-2026.12.8-${i}`, s.a1]);
	const many = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.8-azk.1' });
	assert.equal(many.ok, false);
	assert.match(many.error, /候補のタグが多すぎる（31 件）/);
	// fork を読めない（通信の失敗）はやり直せる失敗
	sh(s.misskey, ['remote', 'add', 'gone', join(s.root, 'no-such-repo')]);
	assert.equal(findServerTag(s.misskey, { remote: 'gone', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.1-azk.2' }).transient, true);
});

test('2027-01-01 azkey: タグの付け替え（同じ名前のタグが手元と fork で別の commit を指す）に気づいたら止める', (t) => {
	const s = setupTagFork();
	t.after(s.cleanup);
	// 今の base のタグが fork で付け替えられた
	sh(s.fork, ['tag', '-f', '2026.12.1-azk.1', s.a2]);
	const moved = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.1-azk.2' });
	assert.equal(moved.ok, false);
	assert.equal(moved.retagged, true);
	assert.match(moved.error, /タグ 2026\.12\.1-azk\.1 が付け替えられている/);
	sh(s.fork, ['tag', '-f', '2026.12.1-azk.1', s.a1]);
	// 新しい版のタグが、手元に取ってあるものと違う commit を指す
	sh(s.misskey, ['fetch', '-q', '--no-tags', 'azkey', 'refs/tags/2026.12.1-azk.2:refs/tags/2026.12.1-azk.2']);
	sh(s.fork, ['tag', '-f', '2026.12.1-azk.2', s.r3]);
	const moved2 = findServerTag(s.misskey, { remote: 'azkey', currentTag: '2026.12.1-azk.1', serverVersion: '2026.12.1-azk.2' });
	assert.equal(moved2.ok, false);
	assert.equal(moved2.retagged, true);
	assert.match(moved2.error, /タグ 2026\.12\.1-azk\.2 が付け替えられている/);
	// build の fetch（上書きしない）も付け替えを断る。pipeline はこの失敗を「確認が必要」にする
	const f = git(s.misskey, ['fetch', '--no-tags', 'azkey', 'refs/tags/2026.12.1-azk.2:refs/tags/2026.12.1-azk.2'], { env: ENV });
	assert.equal(f.ok, false);
	assert.match(f.stderr, /clobber|rejected/);
});
