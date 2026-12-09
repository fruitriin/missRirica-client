import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	isMacJunkName,
	isVariantOnlyClientAsset,
	shouldSkipViteEntry,
	usesLocaleInlinedBoot,
} from '../../script/lib/shell-bundle-rules.mjs';

test('isMacJunkName: AppleDouble と .DS_Store を弾く', () => {
	assert.equal(isMacJunkName('._1f552.png'), true);
	assert.equal(isMacJunkName('.DS_Store'), true);
	assert.equal(isMacJunkName('1f552.png'), false);
	assert.equal(isMacJunkName('_boot_.js'), false);
});

test('isVariantOnlyClientAsset: SoundFont (*.sf2) を variant 専用扱いにする', () => {
	assert.equal(isVariantOnlyClientAsset('GeneralUser-GS.sf2'), true);
	assert.equal(isVariantOnlyClientAsset('piano.SF2'), true);
	assert.equal(isVariantOnlyClientAsset('flush.mp3'), false);
	assert.equal(isVariantOnlyClientAsset('dummy.png'), false);
});

test('usesLocaleInlinedBoot: locale-inlined の boot.js と square 型の boot.js を見分ける', () => {
	assert.equal(
		usesLocaleInlinedBoot("await import(CLIENT_ENTRY ? `/vite/${CLIENT_ENTRY.replace('scripts', lang)}` : '/vite/src/_boot_.ts')"),
		true,
	);
	assert.equal(
		usesLocaleInlinedBoot('await import(`/vite/${CLIENT_ENTRY}`)'),
		false,
	);
});

test('shouldSkipViteEntry: manifest.json・mockServiceWorker.js・locale-inlined の scripts/ を除外する', () => {
	assert.equal(shouldSkipViteEntry('manifest.json', false, { usesLocaleInlined: true }), true);
	assert.equal(shouldSkipViteEntry('manifest.json', false, { usesLocaleInlined: false }), true);
	assert.equal(shouldSkipViteEntry('mockServiceWorker.js', false, { usesLocaleInlined: true }), true);
	assert.equal(shouldSkipViteEntry('._foo.js', false, { usesLocaleInlined: false }), true);
	assert.equal(shouldSkipViteEntry('scripts', true, { usesLocaleInlined: true }), true);
	assert.equal(shouldSkipViteEntry('scripts', true, { usesLocaleInlined: false }), false);
	assert.equal(shouldSkipViteEntry('ja-JP', true, { usesLocaleInlined: true }), false);
	assert.equal(shouldSkipViteEntry('assets', true, { usesLocaleInlined: true }), false);
	assert.equal(shouldSkipViteEntry('loader', true, { usesLocaleInlined: true }), false);
});
