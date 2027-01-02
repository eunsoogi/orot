import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// UIKit's launch argument expects these raw category names, not the Swift case names.
const categories = new Set(
  [
    'XS',
    'S',
    'M',
    'L',
    'XL',
    'XXL',
    'XXXL',
    'AccessibilityM',
    'AccessibilityL',
    'AccessibilityXL',
    'AccessibilityXXL',
    'AccessibilityXXXL',
  ].map((suffix) => `UICTContentSizeCategory${suffix}`),
);

test('UI tests use recognized UIKit content size category names', () => {
  const directory = 'apps/mobile/ios/OrotUITests';
  const invalid = [];
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.swift'))) {
    const source = readFileSync(join(directory, name), 'utf8');
    for (const [, category] of source.matchAll(/"(UICTContentSizeCategory[^"\r\n]*)"/g)) {
      if (!categories.has(category)) invalid.push(`${name}: ${category}`);
    }
  }
  assert.deepEqual(invalid, []);
});
