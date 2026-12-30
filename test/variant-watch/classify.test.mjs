// variant-watch の分類（Plan 0010 項目 2）を、2026-12-13〜12-18 の版の不一致の実例で確かめる。実行: npm test
// 各例は、そのときの状態（その variant がまだ無い・配っている版が古い）を ctx で再現し、実際に人が取った対応と同じ分類になるかを見る。
// 規則と flavors は test/fixtures/variant-watch/ のスナップショット（2026-12-19）を使う。実物の script/variant-rules.json・flavors.json は
// variant-watch が行を足していくので、それを読むと実行が buiso を足した直後の verify でこのテストが落ちる（2026-12-19 の初回の実行）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	classifyServer, composeRules, forkRepository, monthLowerBoundPattern, parseMismatchTitle, planTargets,
	splitCalendarVersion, suggestFlavorName, suggestVersionRule,
} from '../../script/variant-watch/lib/classify.mjs';

const table = JSON.parse(readFileSync(new URL('../fixtures/variant-watch/variant-rules.json', import.meta.url), 'utf-8'));
const flavorsJson = JSON.parse(readFileSync(new URL('../fixtures/variant-watch/flavors.json', import.meta.url), 'utf-8'));

/** その時点の状態: without に挙げた variant は規則・flavors・catalog から外す */
function ctxAt({ without = [], catalog = {}, ignore = [] } = {}) {
	const drop = new Set(without);
	const rules = composeRules({
		rules: table.rules.filter((r) => !drop.has(r.variant)),
		repositoryRules: table.repositoryRules.filter((r) => !drop.has(r.variant)),
	});
	return { rules, flavors: flavorsJson.flavors.filter((f) => !drop.has(f.flavor)), catalog, ignore };
}

const server = (host, version, extra = {}) => ({ host, reportedVersion: version, software: 'misskey', meta: { version, repositoryUrl: null, providesTarball: false, ...extra } });

test('題名からサーバーの版を取り出す（[版の不一致] の接頭辞の有無どちらも）', () => {
	assert.equal(parseMismatchTitle('[版の不一致] 同梱されていないサーバーのバージョン: 2026.12.0-kinel.2'), '2026.12.0-kinel.2');
	assert.equal(parseMismatchTitle('同梱されていないサーバーのバージョン: 2026.7.0-io.3v-205d83aa94'), '2026.7.0-io.3v-205d83aa94');
	assert.equal(parseMismatchTitle('TypeError: x is null'), null);
});

test('12-13 #60: 本家 2026.12.0（まだ variant が無い）→ B（本家のタグを足す）', () => {
	const c = classifyServer(server('misskey.example', '2026.12.0', { repositoryUrl: 'https://github.com/misskey-dev/misskey' }), ctxAt({ without: ['2026.12.0'] }));
	assert.equal(c.kind, 'B');
	assert.equal(c.flavor, '2026.12.0');
});

test('12-13 #61: misskey.vip の tempura 2.0.30（配っているのは 2.0.29）→ A tempura', () => {
	const c = classifyServer(server('misskey.vip', '2026.12.0-tempura-2.0.30', { repositoryUrl: 'https://github.com/lqvp/misskey-tempura' }),
		ctxAt({ catalog: { tempura: '2026.12.0-tempura-2.0.29-ririca.0' } }));
	assert.equal(c.kind, 'A');
	assert.equal(c.flavor, 'tempura');
});

test('12-13 #62: misskey.io の io.3s（配っているのは mhq.3r）→ A io。同じ番号の mhq なら F', () => {
	const io = server('misskey.io', '2026.7.0-io.3s-0123456789', { repositoryUrl: 'https://github.com/MisskeyIO/misskey' });
	assert.equal(classifyServer(io, ctxAt({ catalog: { io: '2026.7.0-mhq.3r-ririca.0' } })).kind, 'A');
	const same = classifyServer(io, ctxAt({ catalog: { io: '2026.7.0-mhq.3s-ririca.0' } }));
	assert.equal(same.kind, 'F');
	// 12-18 の 76: io.4（配っているのは mhq.4a）は番号が違うので A
	assert.equal(classifyServer(server('misskey.io', '2026.7.0-io.4-01ce5ab2fe'), ctxAt({ catalog: { io: '2026.7.0-mhq.4a-ririca.0' } })).kind, 'A');
});

test('12-14 #65: azkey（新しい fork、リポジトリあり）→ C、版の規則とリポジトリの規則の案つき', () => {
	const c = classifyServer(server('azkey.azuki.blue', '2026.12.0-azk.1', { repositoryUrl: 'https://github.com/azuki774/azkey' }), ctxAt({ without: ['azkey'] }));
	assert.equal(c.kind, 'C');
	assert.equal(c.needsConfirmation, null);
	assert.deepEqual(c.source, { type: 'git', url: 'https://github.com/azuki774/azkey', branch: null });
	assert.ok(new RegExp(c.versionRule).test('2026.12.0-azk.1'));
	assert.ok(new RegExp(c.repositoryRule.repository, 'i').test('https://github.com/azuki774/azkey'));
	assert.ok(new RegExp(c.repositoryRule.version).test('2026.12.0-azk.1'));
	assert.ok(!new RegExp(c.repositoryRule.version).test('2026.11.1-azk.1'));
	assert.equal(c.flavor, 'azk');
});

test('12-15 #68: kakurega 2026.12.0（配っているのは 2026.11.1）→ A', () => {
	const c = classifyServer(server('misskey.yukineko.me', '2026.12.0-kakurega.1.45.1'), ctxAt({ catalog: { kakurega: '2026.11.1-kakurega.1.45.1-ririca.0' } }));
	assert.equal(c.kind, 'A');
	assert.equal(c.flavor, 'kakurega');
});

test('12-15・12-16: MISTEMS.126 → .127 → A mistems', () => {
	const c = classifyServer(server('misskey.systems', '2026.12.0-MISTEMS.127'), ctxAt({ catalog: { mistems: '2026.12.0-MISTEMS.126-ririca.0' } }));
	assert.equal(c.kind, 'A');
	assert.equal(c.flavor, 'mistems');
});

test('12-16: sushi（+sushi.1.1.2）と nala（-nala.1）→ C', () => {
	const sushi = classifyServer(server('sushi.ski', '2026.11.0+sushi.1.1.2', { repositoryUrl: 'https://github.com/mendakon/sushiski' }), ctxAt({ without: ['sushi'] }));
	assert.equal(sushi.kind, 'C');
	assert.equal(sushi.flavor, 'sushi');
	assert.ok(new RegExp(sushi.versionRule).test('2026.11.0+sushi.1.1.2'));
	assert.ok(!new RegExp(sushi.versionRule).test('2026.11.0'));
	const nala = classifyServer(server('misskey.t1nyb0x.cloud', '2026.12.0-nala.1', { repositoryUrl: 'https://github.com/t1nyb0x/misskey' }), ctxAt({ without: ['nala'] }));
	assert.equal(nala.kind, 'C');
	assert.equal(nala.flavor, 'nala');
	assert.equal(nala.needsConfirmation, null);
});

test('12-17: LTN（repositoryUrl なし・tarball あり）→ C、tarball の手作業として確認が要る', () => {
	const c = classifyServer(server('live-theater.net', '2026.11.1-ltn.29149', { providesTarball: true }), ctxAt({ without: ['ltn'] }));
	assert.equal(c.kind, 'C');
	assert.equal(c.source.type, 'tarball');
	assert.equal(c.source.url, 'https://live-theater.net/tarball/misskey-2026.11.1-ltn.29149.tar.gz');
	assert.match(c.needsConfirmation, /tarball/);
});

test('12-17: type4ny（本家の版を名乗り、リポジトリが本家以外）→ C、リポジトリの規則だけ', () => {
	const c = classifyServer(server('prismisskey.space', '2026.12.0', { repositoryUrl: 'https://github.com/Type4ny-project/type4ny' }), ctxAt({ without: ['type4ny'] }));
	assert.equal(c.kind, 'C');
	assert.equal(c.versionRule, null);
	assert.ok(c.repositoryRule != null);
	assert.equal(c.flavor, 'type4ny');
});

test('12-17: CherryPick 4.17.0（年月の版でない）→ C、確認が要る。今は cherrypick の variant がある', () => {
	const kokonect = { host: 'kokonect.link', software: 'cherrypick', meta: { version: '4.17.0', repositoryUrl: 'https://github.com/kokonect-link/cherrypick', basedMisskeyVersion: '2025.10.2' } };
	const before = classifyServer(kokonect, ctxAt({ without: ['cherrypick', 'yodangang'] }));
	assert.equal(before.kind, 'C');
	assert.match(before.needsConfirmation, /年月の版ではない/);
	assert.equal(classifyServer(kokonect, ctxAt({ catalog: { cherrypick: '4.17.0-ririca.0' } })).kind, 'F');
});

test('12-22: Sharkey・Calckey 系は除外せず、確認が必要な C にする。配っている Cluckey は F・新しい版は A', () => {
	const sharkey = classifyServer({ host: 'shark.example', software: 'sharkey', meta: { version: '2025.4.7', repositoryUrl: 'https://activitypub.software/TransFem-org/Sharkey' } }, ctxAt());
	assert.equal(sharkey.kind, 'C');
	assert.match(sharkey.needsConfirmation, /sharkey/);
	assert.equal(sharkey.ignoreEntry, undefined);
	// repositoryUrl が無く本家と同じ形の版でも、本家のタグ（B）として扱わない
	const plain = classifyServer({ host: 'fire.example', software: 'firefish', meta: { version: '2026.12.0' } }, ctxAt());
	assert.equal(plain.kind, 'C');
	assert.match(plain.needsConfirmation, /firefish/);

	const mkkey = { host: 'mkkey.net', software: 'cluckey', meta: { version: '2026.12.21+90c1df', repositoryUrl: 'https://codeberg.org/calckey/calckey' } };
	// フィクスチャの表には cluckey が無いので、ここで足す
	const withCluckey = (deployed) => {
		const ctx = ctxAt({ catalog: { cluckey: deployed } });
		ctx.rules.push({ repository: '^https?://codeberg\\.org/calckey/calckey/?$', version: '^\\d{4}\\.\\d{1,2}\\.\\d{1,2}\\+[0-9a-f]{6}$', variant: 'cluckey' });
		ctx.flavors = [...ctx.flavors, { flavor: 'cluckey', base: 'mkkey/develop', kind: 'calckey' }];
		return ctx;
	};
	assert.equal(classifyServer(mkkey, withCluckey('2026.12.21-ririca.0+90c1df')).kind, 'F');
	const newer = classifyServer(mkkey, withCluckey('2026.12.19-ririca.0+350c8c'));
	assert.equal(newer.kind, 'A');
	assert.equal(newer.flavor, 'cluckey');
});

test('12-17: ソース非公開・Misskey 以外の実装 → D（nodeinfo で見分けて除外の一覧へ）', () => {
	const corpsekey = classifyServer({ host: 'corpse.example', software: 'corpsekey', meta: { version: '2025.4.7' } }, ctxAt());
	assert.equal(corpsekey.kind, 'D');
	assert.deepEqual(corpsekey.ignoreEntry.host, 'corpse.example');
	const ignored = classifyServer(server('fujisan.example', '2026.11.1-fuji.1'), ctxAt({ ignore: [{ host: 'fujisan.example', reason: 'ソース非公開' }] }));
	assert.equal(ignored.kind, 'D');
	assert.equal(ignored.alreadyIgnored, true);
});

test('12-18: juice +6.0 は配っている → F、hanami の新しいコミット数 → A、kinel.2 → A、buiso → C', () => {
	assert.equal(classifyServer(server('mk-juice.dev', '2026.12.0-juice+6.0'), ctxAt({ catalog: { juice: '2026.12.0-juice+6.0-ririca.0' } })).kind, 'F');
	const hanami = classifyServer(server('misskey.flowers', '2026.11.1-hanami.29942+acea4e8f2c', { repositoryUrl: 'https://github.com/hanamisskey/misskey' }),
		ctxAt({ catalog: { hanami: '2026.11.1-hanami.29936-ririca.0' } }));
	assert.equal(hanami.kind, 'A');
	assert.equal(hanami.matchedBy, 'version', '版の規則で選ぶ fork（作ったあと接尾辞まで揃うかを確かめる）');
	assert.equal(classifyServer(server('misskey.niri.la', '2026.12.0-kinel.2', { repositoryUrl: 'https://github.com/niri-la/misskey.niri.la' }),
		ctxAt({ catalog: { kinel: '2026.11.1-kinel.1-ririca.0' } })).kind, 'A');
	const buiso = classifyServer(server('buicha.social', '2026.10.1-buiso.1', { repositoryUrl: 'https://github.com/i544c-me/buicha-social-misskey' }), ctxAt());
	assert.equal(buiso.kind, 'C');
	assert.equal(buiso.flavor, 'buiso');
	assert.equal(buiso.needsConfirmation, null);
});

test('本家の古い版・試験版 → E、サーバーに届かない → E', () => {
	assert.equal(classifyServer(server('rhythmisskey.games', '2024.11.0'), ctxAt()).kind, 'E');
	assert.equal(classifyServer(server('beta.example', '2026.12.1-beta.2'), ctxAt()).kind, 'E');
	assert.equal(classifyServer({ host: 'down.example', meta: null, metaError: 'timeout' }, ctxAt()).kind, 'E');
});

test('リポジトリの規則でしか見分けられない fork は、元の本家の版が新しくなったときだけ作り直す', () => {
	// misskey.resonite.love（anatawa12/misskey を名乗り、接尾辞は -resonite-love）。配っている anatawa12 は 2026.11.1-vrtl.1
	const resonite = server('misskey.resonite.love', '2026.11.1-resonite-love.16', { repositoryUrl: 'https://github.com/anatawa12/misskey' });
	assert.equal(classifyServer(resonite, ctxAt({ catalog: { anatawa12: '2026.11.1-vrtl.1-ririca.0' } })).kind, 'E');
	const newer = server('misskey.resonite.love', '2026.12.0-resonite-love.20', { repositoryUrl: 'https://github.com/anatawa12/misskey' });
	const a = classifyServer(newer, ctxAt({ catalog: { anatawa12: '2026.11.1-vrtl.1-ririca.0' } }));
	assert.equal(a.kind, 'A');
	assert.equal(a.matchedBy, 'repository');
	assert.equal(planTargets([a]).targets[0].matchedBy, 'repository');
});

test('planTargets: 同じ variant を指すサーバーを 1 つにまとめ、一番新しい版を的にする', () => {
	const ctx = ctxAt({ catalog: { io: '2026.7.0-mhq.3r-ririca.0' } });
	const a = { ...classifyServer(server('misskey.io', '2026.7.0-io.3s-0123456789'), ctx), issues: ['MISSRIRICA-62'] };
	const b = { ...classifyServer(server('misskey.io', '2026.7.0-io.3t-abcdef0123'), ctx), issues: ['MISSRIRICA-63'] };
	const e = classifyServer(server('rhythmisskey.games', '2024.11.0'), ctx);
	const plan = planTargets([a, b, e]);
	assert.equal(plan.targets.length, 1);
	assert.equal(plan.targets[0].flavor, 'io');
	assert.deepEqual(plan.targets[0].issues, ['MISSRIRICA-62', 'MISSRIRICA-63']);
	assert.equal(plan.targets[0].targetVersion, '2026.7.0-io.3t-abcdef0123');
	assert.equal(plan.records.length, 1);
});

test('補助: 版の分け方・規則の案・名前の案・月の下限の正規表現', () => {
	assert.deepEqual(splitCalendarVersion('2025-9.0-Fix0'), { year: 2025, month: 9, patch: 0, base: '2025.9.0', suffix: '-Fix0' });
	assert.equal(splitCalendarVersion('4.17.0'), null);
	assert.equal(suggestVersionRule('.sh-1'), null);
	assert.equal(suggestVersionRule('-beta.1'), null);
	assert.equal(suggestVersionRule('-kinel.2'), '-kinel([.+\\d-]|$)');
	assert.equal(suggestFlavorName({ suffix: '-io.3', repository: null, host: 'misskey.io' }, ['io']), 'misskey');
	assert.equal(forkRepository('https://github.com/misskey-dev/misskey'), null);
	assert.deepEqual(forkRepository('https://github.com/foo/bar/tree/dev/x'), { url: 'https://github.com/foo/bar', owner: 'foo', name: 'bar', branch: 'dev/x' });
	// 2026-12-18 に手で書いた repositoryRules の version と同じ形になる
	assert.equal(monthLowerBoundPattern(2026, 11), '^(?:2026[.-](?:11|12)|20(?:2[7-9]|[3-9]\\d)[.-]\\d{1,2})\\.');
	assert.equal(monthLowerBoundPattern(2026, 12), table.repositoryRules.find((r) => r.variant === 'mistems').version);
	const re = new RegExp(monthLowerBoundPattern(2029, 3));
	assert.ok(re.test('2029.3.0') && re.test('2030.1.0') && !re.test('2029.2.0') && !re.test('2028.12.0'));
});

test('12-30 MISSRIRICA-93: /api/meta が取れなくても、Sentry の版が版の規則で既知の variant に決まれば作り直しに進める', () => {
	// misskey.04.si は 443 番が時間切れで /api/meta を読めない。Sentry の版（server_version）は 2026.12.0-pie-3.7.3
	const down = (host, reportedVersion) => ({ host, reportedVersion, meta: null, software: null, metaError: '/api/meta: The operation was aborted due to timeout' });
	const a = classifyServer(down('misskey.04.si', '2026.12.0-pie-3.7.3'), ctxAt({ catalog: { pie: '2026.11.1-pie-3.7.3-ririca.0' } }));
	assert.equal(a.kind, 'A');
	assert.equal(a.flavor, 'pie');
	assert.equal(a.version, '2026.12.0-pie-3.7.3', '作り直しの的にする版は Sentry の版');
	assert.equal(a.matchedBy, 'version');
	assert.equal(a.versionSource, 'sentry');
	// その版をもう配っていれば F（記録だけ）
	assert.equal(classifyServer(down('misskey.04.si', '2026.12.0-pie-3.7.3'), ctxAt({ catalog: { pie: '2026.12.0-pie-3.7.3-ririca.0' } })).kind, 'F');
	// 新しい fork（規則に当たらない）・規則だけあって variant が無い・本家の版は、今までどおり記録だけ
	assert.equal(classifyServer(down('new.example', '2026.12.0-brandnew.1'), ctxAt()).kind, 'E');
	assert.equal(classifyServer(down('misskey.04.si', '2026.12.0-pie-3.7.3'), { ...ctxAt(), flavors: ctxAt().flavors.filter((f) => f.flavor !== 'pie') }).kind, 'E');
	assert.equal(classifyServer(down('plain.example', '2026.12.9'), ctxAt()).kind, 'E');
	assert.equal(classifyServer(down('none.example', null), ctxAt()).kind, 'E');
	// Sentry の版が配っている版より新しくなければ記録だけ（古いイベント。作り直しても fork の先頭の版とは揃わない）
	assert.equal(classifyServer(down('misskey.04.si', '2026.10.0-pie-3.7.0'), ctxAt({ catalog: { pie: '2026.11.1-pie-3.7.3-ririca.0' } })).kind, 'E');
	// /api/meta が取れたサーバーと混ざったら、作り直しの的にする版は /api/meta の版（Sentry の版は端末が送る値）
	const plan = planTargets([
		{ ...classifyServer(down('fake.example', '9999.1.0-pie-9'), ctxAt({ catalog: { pie: '2026.11.1-pie-3.7.3-ririca.0' } })), issues: ['I-1'] },
		{ ...classifyServer(server('pie.example', '2026.12.1-pie-3.7.4'), ctxAt({ catalog: { pie: '2026.11.1-pie-3.7.3-ririca.0' } })), issues: ['I-2'] },
	]);
	assert.equal(plan.targets.length, 1);
	assert.equal(plan.targets[0].targetVersion, '2026.12.1-pie-3.7.4');
	assert.equal(plan.targets[0].servers[0].host, 'pie.example');
	// 除外の一覧は meta が取れなくても先に効く
	assert.equal(classifyServer(down('misskey.04.si', '2026.12.0-pie-3.7.3'), ctxAt({ ignore: [{ host: 'misskey.04.si', reason: 'x' }] })).kind, 'D');
});
