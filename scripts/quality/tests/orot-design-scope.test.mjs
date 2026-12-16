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
    'apps/mobile/test-support/fixture.ts',
  ])
    assert.deepEqual(ruleIds(rawColor, path), [], path);
});

test('legacy fixture names do not exempt app source from design rules', () => {
  for (const path of [
    'apps/mobile/src/layout/probeTestSupport.ts',
    'apps/mobile/src/calendar/__fixtures__/probe.ts',
    'apps/mobile/src/routes/testFixtures/probe.tsx',
    'apps/mobile/src/recording/testing/example.tsx',
  ])
    assert.deepEqual(ruleIds(rawColor, path), ['orot-design/no-raw-color-literals'], path);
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

test('token rules cover every app source file outside tests', () => {
  const rawSpacing = 'export const style = { gap: 12 };\n';
  // Areas migrated in the last step, plus a directory that does not exist yet.
  for (const path of [
    'src/layout/Probe.ts',
    'src/routes/overview/Probe.ts',
    'src/calendar/Probe.ts',
    'src/recording/Probe.tsx',
    'src/agent/execution/Probe.ts',
    'src/medicalDocuments/Probe.tsx',
    'src/providers/selection/Probe.ts',
    'src/futureArea/Probe.tsx',
    'App.tsx',
  ])
    assert.deepEqual(
      ruleIds(rawSpacing, `apps/mobile/${path}`),
      ['orot-design/no-raw-spacing'],
      path,
    );
  // Token definitions, other packages, and test support stay outside the token rules.
  for (const path of [
    'apps/mobile/src/layout/appSpacing.ts',
    'packages/domain/src/probe.ts',
    'apps/mobile/src/calendar/__tests__/Probe.tsx',
    'apps/mobile/test-support/fixture.tsx',
    'apps/mobile/src/calendar/testSupport/probe.ts',
    'apps/mobile/src/calendar/Probe.test.tsx',
    'apps/mobile/src/layout/Probe.spec.tsx',
    'apps/mobile/src/recording/testSupport/recordingTestSupport.ts',
  ])
    assert.deepEqual(ruleIds(rawSpacing, path), [], path);
});

test('raw palettes are rejected everywhere in app source except their definition', () => {
  const direct =
    "import { appColorPalettes } from '../layout/appColors';\nexport const palettes = appColorPalettes;\n";
  assert.deepEqual(ruleIds(direct, 'apps/mobile/src/routes/Probe.ts'), [
    'orot-design/no-direct-app-color-palettes',
  ]);
});
