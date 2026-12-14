import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const mobileRoot = path.join(repoRoot, 'apps/mobile');
const transformer = require(path.join(repoRoot, 'scripts/jest/fast-transformer.cjs'));
const jestOptions = {
  config: { rootDir: mobileRoot, cwd: mobileRoot },
  configString: '{}',
};

test('routes project TS/TSX to light-babel and JS/node_modules to full-babel', () => {
  assert.equal(
    transformer.selectTransformMode(path.join(repoRoot, 'packages/domain/src/sample.ts')),
    'light-babel',
  );
  assert.equal(
    transformer.selectTransformMode(path.join(repoRoot, 'apps/mobile/src/sample.tsx')),
    'light-babel',
  );
  assert.equal(
    transformer.selectTransformMode(path.join(mobileRoot, 'node_modules/react-native/index.js')),
    'full-babel',
  );
  assert.equal(
    transformer.selectTransformMode(
      path.join(mobileRoot, 'test-support/localDietRepositoryMock.js'),
    ),
    'full-babel',
  );
});

test('transpiles TypeScript and TSX on light-babel while keeping native async/await', () => {
  const tsFile = path.join(repoRoot, 'packages/domain/src/example.ts');
  const tsResult = transformer.process(
    'export interface Item { id: string }\nexport async function read(item: Item): Promise<string> { return item.id; }\n',
    tsFile,
    jestOptions,
  );
  assert.match(tsResult.code, /exports\.read\s*=/);
  assert.match(tsResult.code, /async function read/);
  assert.doesNotMatch(tsResult.code, /interface Item/);

  const tsxFile = path.join(mobileRoot, 'src/example.tsx');
  const tsxResult = transformer.process(
    'export function Label({ text }: { text: string }) { return <span>{text}</span>; }\n',
    tsxFile,
    jestOptions,
  );
  assert.match(tsxResult.code, /react\/jsx-runtime/);
  assert.match(tsxResult.code, /exports\.Label\s*=/);
});

test('hoists jest.mock calls ahead of imports via light-babel', () => {
  const testFile = path.join(mobileRoot, 'src/__tests__/hoist.test.ts');
  const source = [
    "import { value } from './dep';",
    "jest.mock('./dep', () => ({ value: 42 }));",
    'export const result = value;',
  ].join('\n');
  const transformed = transformer.process(source, testFile, jestOptions);
  const mockMatch = /(?:jest|_getJestObj\(\))\.mock\(\s*['"]\.\/dep['"]/.exec(transformed.code);
  const requireMatch = /require\(\s*['"]\.\/dep['"]\s*\)/.exec(transformed.code);
  assert.ok(mockMatch, 'expected jest.mock call in transformed output');
  assert.ok(requireMatch, 'expected require("./dep") in transformed output');
  assert.ok(
    requireMatch.index > mockMatch.index,
    'expected jest.mock to be hoisted before require("./dep")',
  );
});

test('changes cache key when source text or filename changes', () => {
  const fileA = path.join(repoRoot, 'packages/domain/src/a.ts');
  const fileB = path.join(repoRoot, 'packages/domain/src/b.ts');
  const key1 = transformer.getCacheKey('export const a = 1;', fileA, jestOptions);
  const key2 = transformer.getCacheKey('export const a = 2;', fileA, jestOptions);
  const key3 = transformer.getCacheKey('export const a = 1;', fileB, jestOptions);
  assert.notEqual(key1, key2);
  assert.notEqual(key1, key3);
});
