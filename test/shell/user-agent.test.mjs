// シェルのネイティブ通信の User-Agent（src/shell/user-agent.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	androidVersionFromUserAgent,
	buildShellUserAgent,
	createShellUserAgent,
	normalizeOsVersion,
	sanitizeVersion,
} from '../../src/shell/user-agent.js';

test('buildShellUserAgent: 版と OS の版を名乗る', () => {
	assert.equal(buildShellUserAgent({ version: '2.0.1', platform: 'android', osVersion: '14' }), 'MissRirica/2.0.1 (Android 14; Capacitor)');
	assert.equal(buildShellUserAgent({ version: '2.0.1', platform: 'ios', osVersion: '18.1.0' }), 'MissRirica/2.0.1 (iOS 18.1; Capacitor)');
});

test('buildShellUserAgent: OS の版が取れなければ省く', () => {
	assert.equal(buildShellUserAgent({ version: '2.0.1', platform: 'ios', osVersion: null }), 'MissRirica/2.0.1 (iOS; Capacitor)');
	assert.equal(buildShellUserAgent({ version: '2.0.1', platform: 'android' }), 'MissRirica/2.0.1 (Android; Capacitor)');
});

test('buildShellUserAgent: 版が無い・プラットフォームが不明なときは名前だけを名乗る', () => {
	assert.equal(buildShellUserAgent({ version: null, platform: 'ios' }), 'MissRirica (iOS; Capacitor)');
	assert.equal(buildShellUserAgent({ version: '2.0.1', platform: 'web' }), 'MissRirica/2.0.1');
	assert.equal(buildShellUserAgent(), 'MissRirica');
});

test('buildShellUserAgent: ほかのブラウザやアプリを名乗らない（ASCII だけ）', () => {
	const ua = buildShellUserAgent({ version: '2.0.1-ota.3', platform: 'android', osVersion: '15' });
	assert.doesNotMatch(ua, /Mozilla|Safari|Chrome|AppleWebKit/);
	assert.match(ua, /^[\x20-\x7e]+$/);
});

test('sanitizeVersion: トークンに使えない文字は置き換える', () => {
	assert.equal(sanitizeVersion('2.0.1'), '2.0.1');
	assert.equal(sanitizeVersion('2.0.1 (テスト)'), '2.0.1');
	assert.equal(sanitizeVersion('2.0.1 ota/3'), '2.0.1-ota-3');
	assert.equal(sanitizeVersion(''), null);
	assert.equal(sanitizeVersion(undefined), null);
});

test('normalizeOsVersion: 末尾の .0 を省く', () => {
	assert.equal(normalizeOsVersion('14.0.0'), '14');
	assert.equal(normalizeOsVersion('18_1'), '18.1');
	assert.equal(normalizeOsVersion('15.1.2'), '15.1.2');
	assert.equal(normalizeOsVersion('abc'), null);
});

test('androidVersionFromUserAgent: 縮小された UA（Android 10; K）は読まない', () => {
	assert.equal(androidVersionFromUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36'), '14');
	assert.equal(androidVersionFromUserAgent('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36'), null);
	assert.equal(androidVersionFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)'), null);
});

test('createShellUserAgent: Android は UA-CH の platformVersion を優先する', async () => {
	const win = {
		Capacitor: { getPlatform: () => 'android' },
		navigator: {
			userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36',
			userAgentData: { getHighEntropyValues: async () => ({ platformVersion: '15.0.0' }) },
		},
	};
	assert.equal(await createShellUserAgent(win, '2.0.1'), 'MissRirica/2.0.1 (Android 15; Capacitor)');
});

test('createShellUserAgent: iOS は UA の固定された版（18_6）を使わず省く', async () => {
	const win = {
		Capacitor: { getPlatform: () => 'ios' },
		navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15' },
	};
	assert.equal(await createShellUserAgent(win, '2.0.1'), 'MissRirica/2.0.1 (iOS; Capacitor)');
});

test('createShellUserAgent: Web（開発プレビュー）では付けない', async () => {
	assert.equal(await createShellUserAgent({ Capacitor: { getPlatform: () => 'web' } }, '2.0.1'), null);
	assert.equal(await createShellUserAgent({}, '2.0.1'), null);
});

test('capacitor.config.json の appendUserAgent は「MissRirica/<版>」の形で末尾に足す', () => {
	const config = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'capacitor.config.json'), 'utf-8'));
	assert.match(config.appendUserAgent, /^MissRirica\/\d+\.\d+\.\d+$/);
	assert.equal(config.overrideUserAgent, undefined); // 既存の UA を置き換えない
});
