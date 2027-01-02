import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { detectDuplicates, sourceFormat } from '../duplication-detector.mjs';

const config = JSON.parse(readFileSync(new URL('../../../.jscpd.json', import.meta.url), 'utf8'));
const content = Array.from(
  { length: 14 },
  (_, i) => `const fixtureValue${i} = transformInput(${i}, "same");`,
).join('\n');
const product = ['syntheticA', 'syntheticB', 'syntheticC'].map(
  (name) => `apps/mobile/src/${name}.ts`,
);
const detect = (paths) =>
  detectDuplicates(
    paths.map((path) => ({ path, format: sourceFormat(path, config), content })),
    config,
  );

test('reports every pair of identical source windows, not just one original', () => {
  const { duplicates, problems } = detect(product);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    duplicates.map((pair) => [pair.firstFile.name, pair.secondFile.name].sort().join('|')).sort(),
    [0, 1].flatMap((i) => product.slice(i + 1).map((next) => `${product[i]}|${next}`)).sort(),
  );
});

test('a short test seen first cannot mask a later product pair', () => {
  const { duplicates, problems } = detect([
    'apps/mobile/src/__tests__/synthetic.test.ts',
    ...product.slice(0, 2),
  ]);
  assert.deepEqual(problems, []);
  assert.equal(duplicates.length, 1);
  assert.deepEqual(
    [duplicates[0].firstFile.name, duplicates[0].secondFile.name].sort(),
    product.slice(0, 2),
  );
});
