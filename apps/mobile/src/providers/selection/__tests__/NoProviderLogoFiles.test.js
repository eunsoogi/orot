import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// #3359: providers are shown by name and the key icon, never a company logo.
// Inspect versioned app source, including iOS catalog entries and tracked dot
// folders. Local coverage, dependency installs and build output aren't source.
const app = join(__dirname, '../../../..');
const files = [
  ...new Set(
    execFileSync('git', ['ls-files', '-z', '--', '.'], {
      cwd: app,
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean),
  ),
];
const folders = [
  ...new Set(
    files.flatMap(file => {
      const parts = file.split('/');
      return parts
        .slice(0, -1)
        .map((_part, index) => parts.slice(0, index + 1).join('/'));
    }),
  ),
];
const imageFile = /\.(png|jpe?g|gif|svg|webp|heic|pdf|bmp|avif|ico|tiff?)$/i;

test('the app has no provider logo artwork', () => {
  // Every image is listed here, so new artwork, with or without a vendor
  // name, needs a review against #3359 before it is added.
  expect(files.filter(file => imageFile.test(file))).toEqual([
    'ios/OrotMobile/Images.xcassets/AppIcon.appiconset/AppIcon-1024.png',
    'src/assistantAppearance/assets/onboarding-reference.png',
    'src/assistantAppearance/assets/voice-reference.png',
  ]);
  // Asset catalogs hold only the app icon: no logo imageset and no custom
  // symbol next to the key.
  expect(folders.filter(folder => /\.[a-z]+set$/i.test(folder))).toEqual([
    'ios/OrotMobile/Images.xcassets/AppIcon.appiconset',
  ]);
  // No file or folder anywhere is named after a vendor logo.
  expect(
    [...files, ...folders].filter(path =>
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
