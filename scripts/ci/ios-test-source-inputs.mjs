import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

// Official SwiftPM setup must preserve the app-owned privacy manifest.
const path = 'apps/mobile/ios/OrotMobile/PrivacyInfo.xcprivacy';
const original = execFileSync('git', ['show', 'HEAD:' + path]);
const parse = (input) =>
  JSON.parse(
    execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input, encoding: 'utf8' }),
  );
const current = execFileSync('plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' });
if (!isDeepStrictEqual(parse(original), JSON.parse(current)))
  throw new Error('Generated platform privacy metadata changed its meaning');
if (!original.equals(readFileSync(path)))
  throw new Error('SwiftPM setup changed the committed privacy manifest');
