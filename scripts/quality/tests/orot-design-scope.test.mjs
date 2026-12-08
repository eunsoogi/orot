import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';
import { mobileRoot, root } from './orot-design-rule-tester.mjs';

/** Lint stdin through the same pnpm entry point and explicit config as scripts/quality/lint.mjs. */
function lint(source, path) {
  const run = spawnSync(
    'pnpm',
    [
      '--filter',
      '@orot/mobile',
      'exec',
      'eslint',
      '--config',
      resolve(mobileRoot, '.eslintrc.js'),
      '--no-ignore',
      '--format',
      'json',
      '--stdin',
      '--stdin-filename',
      resolve(root, path),
    ],
    { cwd: root, encoding: 'utf8', input: source },
  );
  assert.ok(run.stdout.startsWith('['), `${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout)[0];
}

/** Lint stdin with the mobile ESLint binary from the repository root instead of apps/mobile. */
function lintFromRoot(source, path) {
  const run = spawnSync(
    resolve(mobileRoot, 'node_modules/.bin/eslint'),
    ['--config', resolve(mobileRoot, '.eslintrc.js'), '--no-ignore', '--format', 'json'].concat([
      '--stdin',
      '--stdin-filename',
      resolve(root, path),
    ]),
    { cwd: root, encoding: 'utf8', input: source },
  );
  assert.ok(run.stdout.startsWith('['), `${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout)[0];
}

const rawColor = "export const style = { color: '#191f28' };\n";

function ruleIds(source, path) {
  return lint(source, path).messages.map((message) => message.ruleId);
}

test('design rules apply to mobile app source and App.tsx', () => {
  assert.deepEqual(ruleIds(rawColor, 'apps/mobile/src/layout/Probe.ts'), [
    'orot-design/no-raw-color-literals',
  ]);
  assert.deepEqual(ruleIds(rawColor, 'apps/mobile/App.tsx'), ['orot-design/no-raw-color-literals']);
});

test('design rules never reach packages or test harness files', () => {
  for (const path of [
    'packages/domain/src/probe.ts',
    'apps/mobile/src/layout/__tests__/probe.test.ts',
    'apps/mobile/src/layout/testSupport/probe.ts',
    'apps/mobile/src/layout/probeTestSupport.ts',
  ])
    assert.deepEqual(ruleIds(rawColor, path), [], path);
});

test('the palette source of truth may define raw colors', () => {
  assert.deepEqual(ruleIds(rawColor, 'apps/mobile/src/layout/appColors.ts'), []);
});

test('a design-rule suppression needs a written reason', () => {
  const bare = `// eslint-disable-next-line orot-design/no-raw-color-literals\n${rawColor}`;
  assert.deepEqual(ruleIds(bare, 'apps/mobile/src/layout/Probe.ts'), [
    'eslint-comments/require-description',
  ]);
  const reasoned = `// eslint-disable-next-line orot-design/no-raw-color-literals -- Probe reason.\n${rawColor}`;
  assert.deepEqual(ruleIds(reasoned, 'apps/mobile/src/layout/Probe.ts'), []);
});

test('blanket and unused suppressions fail', () => {
  const unlimited = `/* eslint-disable */\n${rawColor}`;
  assert.ok(
    ruleIds(unlimited, 'apps/mobile/src/layout/Probe.ts').includes(
      'eslint-comments/no-unlimited-disable',
    ),
  );
  // A direct run from the repository root keeps blanket suppression an error too.
  const fromRoot = lintFromRoot(unlimited, 'apps/mobile/src/layout/Probe.ts');
  assert.equal(
    fromRoot.messages.find((m) => m.ruleId === 'eslint-comments/no-unlimited-disable')?.severity,
    2,
  );
  const unused =
    '// eslint-disable-next-line orot-design/no-raw-color-literals -- Nothing here.\nexport const a = 1;\n';
  const result = lint(unused, 'apps/mobile/src/layout/Probe.ts');
  assert.equal(result.warningCount + result.errorCount, 1);
  assert.match(result.messages[0].message, /never reported|Unused eslint-disable directive/);
});

test('token rules cover migrated directories only', () => {
  const rawSpacing = 'export const style = { gap: 12 };\n';
  assert.deepEqual(ruleIds(rawSpacing, 'apps/mobile/src/layout/Probe.ts'), [
    'orot-design/no-raw-spacing',
  ]);
  for (const dir of [
    'appEntry',
    'navigation',
    'routes/overview',
    'ragConversation',
    'healthkit/bloodPressure',
    'ui/charts',
  ])
    assert.deepEqual(ruleIds(rawSpacing, `apps/mobile/src/${dir}/Probe.ts`), [
      'orot-design/no-raw-spacing',
    ]);
  assert.deepEqual(ruleIds(rawSpacing, 'apps/mobile/src/layout/appSpacing.ts'), []);
  assert.deepEqual(ruleIds(rawSpacing, 'packages/domain/src/probe.ts'), []);
  assert.deepEqual(ruleIds(rawSpacing, 'apps/mobile/src/calendar/Probe.ts'), []);
  // Fixtures and spec files stay outside the token rules like other test support.
  for (const path of ['src/layout/__fixtures__/probe.ts', 'src/layout/Probe.spec.tsx'])
    assert.deepEqual(ruleIds(rawSpacing, `apps/mobile/${path}`), []);
});

test('raw palettes are rejected everywhere in app source except their definition', () => {
  const direct =
    "import { appColorPalettes } from '../layout/appColors';\nexport const palettes = appColorPalettes;\n";
  assert.deepEqual(ruleIds(direct, 'apps/mobile/src/routes/Probe.ts'), [
    'orot-design/no-direct-app-color-palettes',
  ]);
});
