import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// #3359: providers are shown by name and the key icon, never a company logo.
// The whole app is scanned (iOS asset catalogs and `assets/` too), apart from
// installed dependencies and build output.
const app = join(__dirname, '../../../..');
const skipped = new Set(['node_modules', 'Pods', 'build', 'DerivedData']);
const paths = [];
const walk = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skipped.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    paths.push({ path: relative(app, path), directory: entry.isDirectory() });
    if (entry.isDirectory()) walk(path);
  }
};
walk(app);
const files = paths.filter(entry => !entry.directory).map(entry => entry.path);

test('the app has no provider logo artwork', () => {
  // Every image is listed here, so new artwork, with or without a vendor
  // name, needs a review against #3359 before it is added.
  expect(
    files.filter(file => /\.(png|jpe?g|gif|svg|webp|heic|pdf)$/i.test(file)),
  ).toEqual([
    'ios/OrotMobile/Images.xcassets/AppIcon.appiconset/AppIcon-1024.png',
    'src/assistantAppearance/assets/onboarding-reference.png',
    'src/assistantAppearance/assets/voice-reference.png',
  ]);
  // Asset catalogs hold only the app icon: no logo imageset and no custom
  // symbol next to the key.
  expect(
    paths
      .filter(entry => entry.directory && /\.[a-z]+set$/i.test(entry.path))
      .map(entry => entry.path),
  ).toEqual(['ios/OrotMobile/Images.xcassets/AppIcon.appiconset']);
  // No file or folder anywhere is named after a vendor logo.
  expect(
    paths
      .map(entry => entry.path)
      .filter(path =>
        /(openai|chatgpt|anthropic|claude|gemini).*(logo|mark|blossom)|blossom/i.test(
          path,
        ),
      ),
  ).toEqual([]);
});

test('the removed logo component does not come back under another name', () => {
  expect(
    files.filter(
      file =>
        /\.tsx?$/.test(file) &&
        !file.includes('__tests__') &&
        /Provider(?:Mark|Logo)|(?:OpenAI|ChatGPT|Anthropic|Claude|Gemini)\w*(?:Mark|Logo)\b/.test(
          readFileSync(join(app, file), 'utf8'),
        ),
    ),
  ).toEqual([]);
});
