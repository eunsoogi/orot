import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectChecksForPaths } from '../changed-paths-select.mjs';
import { MAC_CHECK_EXCLUSIONS } from '../mac-check-exclusions.mjs';
import { hostReason, isHostInput } from '../swift-host-selection.mjs';

const UI_TEST = 'apps/mobile/ios/OrotUITests/ManualHistoryUITests.swift';
const TOOL = 'scripts/ci/ios-test-inventory.mjs';
const EXCLUDED = MAC_CHECK_EXCLUSIONS.map((entry) =>
  entry.endsWith('/') ? entry + 'example.test.mjs' : entry,
);
const reason = (...paths) =>
  hostReason(selectChecksForPaths(paths), false, () => true, selectChecksForPaths);

test('the host skips the excluded tools and keeps every native and tool file', () => {
  assert.equal(reason(...EXCLUDED), 'unchanged');
  assert.equal(reason(...EXCLUDED, 'docs/guide.md'), 'unchanged');
  for (const path of [
    UI_TEST,
    TOOL,
    'apps/mobile/ios/OrotIntegrationTests/NavigationFadeIntegrationTests.m',
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj',
    'scripts/ci/run-command.sh',
    'scripts/ci/new-helper',
    'scripts/tests/native-swift-regressions-host.sh',
    '.github/actions/ios-native-toolchain/action.yml',
    '.github/workflows/unit-test.yml',
    // Swift and toolchain files count by name wherever they are.
    'scripts/ci/tests/fixtures/ios-fixture-runloop.swift',
    'scripts/ci/tests/.nvmrc',
  ]) {
    assert.equal(isHostInput(path), true, path);
    assert.notEqual(reason(...EXCLUDED, path), 'unchanged', path);
  }
});

test('an excluded tool does not hide the reason of another path', () => {
  // Paths are classified in order, so a file sorted after the excluded tool is hidden by it.
  const hidden = 'vendor/patches/example.patch';
  for (const excluded of EXCLUDED) {
    assert.equal(selectChecksForPaths([excluded, hidden]).reason, 'ci-tool-change');
    assert.equal(reason(excluded, hidden), 'shared-dependency-change');
    assert.equal(reason(excluded, 'zz-unknown'), selectChecksForPaths(['zz-unknown']).reason);
    assert.equal(reason(excluded, TOOL), 'ci-tool-change');
  }
  assert.equal(reason(EXCLUDED[0], 'pnpm-lock.yaml'), 'shared-dependency-change');
  assert.equal(reason(EXCLUDED[0], '.github/unknown.yml'), 'unknown-github-configuration');
});

test('a complete selection keeps the host when it cannot be selected again', () => {
  const selection = selectChecksForPaths([EXCLUDED[0], 'docs/guide.md']);
  const complete = () => true;
  assert.equal(hostReason(selection, false, complete), 'ci-tool-change');
  const failing = () => {
    throw new Error('unavailable');
  };
  assert.equal(hostReason(selection, false, complete, failing), 'ci-tool-change');
  const only = selectChecksForPaths([EXCLUDED[0]]);
  assert.equal(hostReason(only, false, complete), 'ci-tool-change');
  // Only a CI tool change is selected again; every other complete selection keeps its reason.
  for (const paths of [[], ['docs/guide.md']]) {
    const unavailable = { all: true, paths, reason: 'comparison-unavailable' };
    assert.equal(
      hostReason(unavailable, false, complete, selectChecksForPaths),
      'comparison-unavailable',
    );
  }
  assert.equal(hostReason(selection, true, complete, selectChecksForPaths), 'forced');
});

test('the selection CLI skips the host for an excluded tool only', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-host-exclusions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  const commit = (path) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), 'changed\n');
    git('add', '.');
    git('commit', '-qm', 'update');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  git('config', 'user.name', 'CI');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'maintenance.auto', 'false');
  const event = join(root, '.git/event.json');
  const cli = fileURLToPath(new URL('../select-changed-paths.mjs', import.meta.url));
  const env = { ...process.env, SELECT_SWIFT_HOST: 'true', GITHUB_EVENT_NAME: 'pull_request' };
  for (const name of ['ACTIONS', 'OUTPUT', 'TOKEN']) delete env['GITHUB_' + name];
  for (const name of ['FORCE_SWIFT_HOST', 'SWIFT_HOST_RECOVERY_CHECK', 'OROT_CHANGE_RECORD'])
    delete env[name];
  let base = commit('docs/guide.md');
  for (const [path, line] of [
    [EXCLUDED[1], 'run=false reason=unchanged'],
    [TOOL, 'run=true reason=ci-tool-change'],
  ]) {
    const head = commit(path);
    const change = {
      action: 'synchronize',
      pull_request: { base: { sha: base }, head: { sha: head } },
    };
    writeFileSync(event, JSON.stringify(change));
    const result = spawnSync(process.execPath, [cli], {
      cwd: root,
      encoding: 'utf8',
      env: { ...env, GITHUB_EVENT_PATH: event },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('Swift host regressions: ' + line), result.stdout);
    base = head;
  }
});
