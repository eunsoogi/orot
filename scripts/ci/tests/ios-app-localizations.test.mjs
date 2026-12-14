import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('UIKit receives the translation language that Orot manages in JavaScript', () => {
  const catalog = readFileSync('apps/mobile/src/i18n/index.ts', 'utf8');
  const defaultLanguage = catalog.match(/export const defaultLanguage = '([^']+)'/)?.[1];
  assert.ok(defaultLanguage, 'the app language must be explicit');
  assert.match(catalog, /export const supportedLanguages = \[defaultLanguage\]/);

  const plist = readFileSync('apps/mobile/ios/OrotMobile/Info.plist', 'utf8');
  const fallback = plist.match(
    /<key>CFBundleDevelopmentRegion<\/key>\s*<string>([^<]+)<\/string>/,
  )?.[1];
  const declared = plist.match(
    /<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/,
  )?.[1];
  assert.ok(declared, 'iOS should know about app-managed localizations');
  const languages = Array.from(
    declared.matchAll(/<string>([^<]+)<\/string>/g),
    (match) => match[1],
  );
  assert.deepEqual(languages, [defaultLanguage]);
  assert.equal(fallback, defaultLanguage);
});
