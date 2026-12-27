import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative, resolve } from 'node:path';
import test from 'node:test';
import { mobileRoot } from './orot-design-rule-tester.mjs';

const config = createRequire(import.meta.url)(resolve(mobileRoot, '.eslintrc.js'));
const rules = [
  'no-direct-native-modules',
  'no-direct-provider-diagnostics',
  'no-direct-app-state-listener',
  'no-raw-confirm-alert',
  'no-raw-date-formatting',
].map((name) => `orot-design/${name}`);

test('shared-module rules are errors for all app source and nothing turns them off', () => {
  const owners = config.overrides.filter((entry) => rules.some((rule) => rule in entry.rules));
  assert.equal(owners.length, 1);
  assert.deepEqual(owners[0].files, ['src/**/*.{ts,tsx}', 'App.tsx']);
  for (const rule of rules) assert.equal(owners[0].rules[rule][0], 'error', rule);
});

test('each allow list names existing owners only', () => {
  const app = config.overrides.find((entry) => rules[0] in entry.rules);
  const files = readdirSync(resolve(mobileRoot, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(mobileRoot, resolve(entry.parentPath, entry.name)));
  const allowed = Object.fromEntries(rules.map((rule) => [rule, app.rules[rule][1].allow]));
  assert.deepEqual(allowed, {
    'orot-design/no-direct-native-modules': [
      'src/native/requireNativeModule.ts',
      'src/providers/diagnostics.ts',
    ],
    'orot-design/no-direct-provider-diagnostics': ['src/providers/diagnostics.ts'],
    'orot-design/no-direct-app-state-listener': ['src/appEntry/appForeground.ts'],
    'orot-design/no-raw-confirm-alert': ['src/ui/confirmDialog.ts'],
    'orot-design/no-raw-date-formatting': ['src/i18n/'],
  });
  for (const entry of Object.values(allowed).flat())
    assert.ok(
      files.some((file) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry)),
      entry,
    );
});
