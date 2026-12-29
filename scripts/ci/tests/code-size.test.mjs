import assert from 'node:assert/strict';
import test from 'node:test';
import { areaOf, countCodeLines } from '../code-size.mjs';

test('blank lines and comments do not count in any language', () => {
  const script = '// a\n\nconst a = 1; // b\n/* c\n d\n*/\n{/* e */}\n  /* f */ call();\n';
  assert.equal(countCodeLines(script, 'a.tsx'), 2);
  assert.equal(countCodeLines('# a\n\nrun: b # c\n', 'a.yml'), 1);
  assert.equal(countCodeLines('<!-- a\nb -->\n<c/>\n', 'a.plist'), 1);
  assert.equal(countCodeLines('# Heading\n\nText\n', 'a.md'), 2);
  assert.equal(countCodeLines('{\n  "a": "// b"\n}\n', 'a.json'), 3);
});

test('tests are counted beside the area they belong to', () => {
  for (const [path, area] of [
    ['apps/mobile/App.tsx', 'apps/mobile'],
    ['apps/mobile/e2e/Probe.tsx', 'apps/mobile (tests)'],
    ['apps/mobile/src/diet/Meal.tsx', 'apps/mobile/src/diet'],
    ['apps/mobile/src/diet/__tests__/Meal.test.tsx', 'apps/mobile/src/diet (tests)'],
    ['apps/mobile/src/diet/testSupport/meal.ts', 'apps/mobile/src/diet (tests)'],
    ['apps/mobile/ios/Navigation/Bar.swift', 'apps/mobile/ios'],
    ['apps/mobile/ios/OrotUITests/Bar.swift', 'apps/mobile/ios (tests)'],
    ['packages/rag/src/index.ts', 'packages/rag'],
    ['packages/README.md', 'packages'],
    ['scripts/ci/tests/a.test.mjs', 'scripts (tests)'],
    ['AGENTS.md', 'repository root'],
  ])
    assert.equal(areaOf(path), area, path);
});
