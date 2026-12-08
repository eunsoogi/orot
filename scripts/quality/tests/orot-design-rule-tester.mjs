import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

export const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const mobileRoot = resolve(root, 'apps/mobile');

// Resolve ESLint and the TypeScript parser exactly as the mobile lint run does.
const mobileRequire = createRequire(resolve(mobileRoot, 'package.json'));
const { RuleTester } = mobileRequire('eslint');
const presetRoot = dirname(realpathSync(mobileRequire.resolve('@react-native/eslint-config')));
const parser = createRequire(resolve(presetRoot, 'package.json')).resolve(
  '@typescript-eslint/parser',
);

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const plugin = mobileRequire('eslint-plugin-orot-design');

/** Run one orot-design rule over TSX cases with the mobile parser. */
export function runRule(name, cases) {
  const tester = new RuleTester({
    parser,
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
  });
  const withFile = (item) => ({
    filename: resolve(mobileRoot, 'src/fixture.tsx'),
    ...(typeof item === 'string' ? { code: item } : item),
  });
  tester.run(name, plugin.rules[name], {
    valid: cases.valid.map(withFile),
    invalid: cases.invalid.map(withFile),
  });
}

/** Shorthand for an invalid case expecting the given number of reports of one message. */
export function invalid(code, messageId, count = 1) {
  return { code, errors: Array.from({ length: count }, () => ({ messageId })) };
}
