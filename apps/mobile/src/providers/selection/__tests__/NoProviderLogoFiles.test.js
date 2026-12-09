import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// #3359: providers are shown by name and the key icon, never a company logo.
test('the app source has no provider logo artwork', () => {
  const root = join(__dirname, '../../..');
  const files = [];
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(root);
  const vendor = /openai|chatgpt|anthropic|claude|gemini|google/i;
  // No vendor-named image files anywhere in the app source.
  expect(
    files.filter(
      file => /\.(png|jpe?g|svg|webp|pdf)$/i.test(file) && vendor.test(file),
    ),
  ).toEqual([]);
  // The removed logo component does not come back under another import.
  expect(
    files.filter(
      file =>
        /\.tsx?$/.test(file) &&
        !file.includes('__tests__') &&
        /ProviderMark\b/.test(readFileSync(file, 'utf8')),
    ),
  ).toEqual([]);
});
