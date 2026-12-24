import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectChecksForEvent } from '../select-changed-paths.mjs';
import { checkoutComplete, hostReason } from '../swift-host-selection.mjs';

const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } = fs;
const CLI_PATH = fileURLToPath(new URL('../select-changed-paths.mjs', import.meta.url));
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const docs = 'M\0docs/guide.md\0';
const source = 'apps/mobile/ios/OrotMobile/MedicationDoseCursor.swift';
const pr = (action = 'synchronize') => ({
  action,
  pull_request: { base: { sha: base, ref: 'stack-parent' }, head: { sha: head } },
});
const select = (diff, action = 'synchronize') =>
  selectChecksForEvent('pull_request', pr(action), () => diff);

const anchors = [
  'scripts/tests/native-swift-regressions-host.sh',
  'scripts/tests/host-file-protection-capability.swift',
  'scripts/tests/MedicationDoseCursorTests.swift',
  'apps/mobile/ios/OrotMobile/MedicationDoseCursor.swift',
  '.github/actions/ios-host-bootstrap/action.yml',
  '.github/actions/ios-host-dependencies/action.yml',
  '.github/workflows/unit-test.yml',
  'scripts/ci/run-command.sh',
  '.nvmrc',
];

function discoverHostInventory() {
  const runner = readFileSync('scripts/tests/native-swift-regressions-host.sh', 'utf8');
  const files = new Set([
    ...anchors,
    '.github/workflows/release.yml',
    '.github/workflows/ios-swift-host-regressions.yml',
    '.github/workflows/e2e-test.yml',
    'scripts/ci/suppress-hosted-spotlight.mjs',
    'scripts/ci/select-changed-paths.mjs',
    'scripts/ci/swift-host-selection.mjs',
    'scripts/ci/swift-host-recovery.mjs',
  ]);
  for (const [regex, prefix] of [
    [/for source in ([\s\S]*?); do/g, 'apps/mobile/ios/OrotMobile/'],
    [/for suite in ([\s\S]*?); do/g, 'scripts/tests/'],
  ]) {
    for (const m of runner.matchAll(regex))
      for (const s of m[1].replace(/\\\n/g, ' ').trim().split(/\s+/))
        files.add(`${prefix}${s}.swift`);
  }
  const helpers = [
    'scripts/tests/native-swift-regressions-host.sh',
    'scripts/tests/standalone-host-checks.sh',
    'scripts/tests/navigation-action-appearance-host.sh',
    'scripts/tests/top-action-native-host.sh',
    'scripts/tests/extract-navigation-chrome-host.mjs',
    'scripts/tests/recording-export-files-host.sh',
    'scripts/tests/recording-backup-eligibility-host.sh',
    'scripts/tests/extract-continued-work-host.mjs',
    'scripts/tests/native-return-hosts.mjs',
    'scripts/tests/extract-live-native-host.mjs',
    'scripts/tests/extract-live-voice-call-host.mjs',
    'scripts/tests/extract-recording-backup-stuck-host.mjs',
  ];
  for (const helper of helpers) {
    files.add(helper);
    const text = readFileSync(helper, 'utf8');
    const pathRe =
      /(?:apps\/mobile\/ios|scripts\/tests|scripts\/ci|\.github\/actions|\.github\/workflows)\/[A-Za-z0-9._/-]+/g;
    for (const m of text.matchAll(pathRe))
      if (!m[0].endsWith('/') && existsSync(m[0])) files.add(m[0]);
    for (const m of text.matchAll(
      /(?:\$(?:memory_sources|live_native_sources)|\$\{nativeRoot\})\/([A-Za-z0-9._-]+)/g,
    ))
      files.add(`apps/mobile/ios/OrotMobile/${m[1]}`);
    for (const m of text.matchAll(/(?:read|ios)\('([^']+)'\)/g))
      files.add(`apps/mobile/ios/${m[1]}`);
  }
  return [...files].sort();
}

function makeAnchorRepo(paths) {
  const dir = mkdtempSync(join(tmpdir(), 'orot-swift-host-'));
  const git = (args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git(['init']);
  git(['config', 'user.name', 'Test User']);
  git(['config', 'user.email', 'test@example.com']);
  for (const rel of paths) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `fixture:${rel}\n`);
  }
  git(['add', '.']);
  git(['commit', '-m', 'seed anchors']);
  return dir;
}

test('stacked PR updates compare merge base to head and main pushes compare both endpoints', () => {
  const cases = [
    ['pull_request', pr('opened'), [base + '...' + head]],
    ['pull_request', pr('synchronize'), [base + '...' + head]],
    ['pull_request', pr('reopened'), [base + '...' + head]],
    ['push', { before: base, after: head }, [base, head]],
  ];
  for (const [event, payload, range] of cases) {
    let actual;
    const docsOnly = selectChecksForEvent(event, payload, (args) => {
      actual = args;
      return docs;
    });
    assert.deepEqual(actual, range);
    assert.equal(hostReason(docsOnly), 'unchanged');
    const mixed = selectChecksForEvent(event, payload, () => docs + 'M\0' + source + '\0');
    assert.equal(hostReason(mixed), 'host-input');
  }
});

test('real host inventory, manifests and toolchain inputs select the Mac for add, delete and both rename sides', () => {
  const inventory = discoverHostInventory();
  assert.ok(inventory.length >= 100, `expected >= 100 host inputs, got ${inventory.length}`);
  for (const file of inventory) assert.equal(existsSync(file), true, `missing on disk: ${file}`);
  const extraPatterns = [
    'Package.swift',
    'Package.resolved',
    '.swift-version',
    '.xcode-version',
    '.tool-versions',
    '.swiftformat',
    '.swiftpm/config.json',
    'Config/Build.xcconfig',
    'apps/mobile/ios/Navigation/NavigationActionDescriptor.swift',
  ];
  for (const path of [...inventory, ...extraPatterns]) {
    for (const diff of [
      'A\0' + path + '\0',
      'D\0' + path + '\0',
      'R100\0' + path + '\0docs/a.md\0',
      'R100\0docs/a.md\0' + path + '\0',
    ]) {
      assert.notEqual(hostReason(select(diff)), 'unchanged', diff);
    }
  }
});

test('checkoutComplete passes on the repository root and fails closed when an anchor or tracked host file is missing', () => {
  assert.equal(checkoutComplete(), true);
  const completeDir = makeAnchorRepo(anchors);
  const missingAnchorDir = makeAnchorRepo(anchors.slice(1));
  try {
    const check = (dir) => hostReason(select(docs), false, () => checkoutComplete(dir));
    assert.equal(checkoutComplete(completeDir), true);
    assert.equal(check(completeDir), 'unchanged');
    unlinkSync(join(completeDir, anchors[0]));
    assert.equal(check(completeDir), 'inventory-unavailable');
    assert.equal(checkoutComplete(missingAnchorDir), false);
    assert.equal(check(missingAnchorDir), 'inventory-unavailable');
  } finally {
    rmSync(completeDir, { recursive: true, force: true });
    rmSync(missingAnchorDir, { recursive: true, force: true });
  }
});

test('manual, release, schedule, uncertain comparisons and rollback switch never skip', () => {
  for (const event of ['workflow_dispatch', 'release', 'schedule', 'repository_dispatch']) {
    assert.notEqual(hostReason(selectChecksForEvent(event, {}, () => docs)), 'unchanged', event);
  }
  for (const diff of ['', docs + 'R100\0docs/old.md\0', 'M\0docs/a.md', 'X\0docs/a.md\0']) {
    assert.notEqual(hostReason(select(diff)), 'unchanged', diff);
  }
  for (const bad of ['R999', 'R101', 'C999', 'R', 'R0100']) {
    const raw = `${bad}\0docs/a.md\0docs/b.md\0`;
    for (const [ev, p] of [
      ['push', { before: base, after: head }],
      ['pull_request', pr()],
    ]) {
      const sel = selectChecksForEvent(ev, p, () => raw);
      assert.equal(sel.all, true, `${ev} ${bad}`);
      assert.equal(sel.reason, 'comparison-unavailable', `${ev} ${bad}`);
      assert.equal(hostReason(sel), 'comparison-unavailable', `${ev} ${bad}`);
    }
  }
  for (const okScore of ['R000', 'R050', 'R092', 'R100', 'C000', 'C100']) {
    const sel = select(`${okScore}\0docs/a.md\0docs/b.md\0`);
    assert.equal(hostReason(sel), 'unchanged', okScore);
  }
  const badSelections = [
    selectChecksForEvent('pull_request', { pull_request: { base: { sha: base } } }, () => docs),
    selectChecksForEvent('push', { before: '0'.repeat(40), after: head }, () => docs),
    selectChecksForEvent('pull_request', pr(), () => {
      throw new Error('diff unavailable');
    }),
  ];
  for (const sel of badSelections) assert.notEqual(hostReason(sel), 'unchanged');
  assert.equal(hostReason(select(docs), true), 'forced');
  assert.equal(
    hostReason(select(docs), false, () => false),
    'inventory-unavailable',
  );
  assert.equal(
    hostReason(select(docs), false, () => {
      throw new Error('missing source');
    }),
    'inventory-unavailable',
  );
});

test('CLI evaluates host selection from an external cwd and fails safe without GITHUB_OUTPUT in Actions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orot-swift-host-cli-'));
  const eventPath = join(dir, 'event.json');
  const outputPath = join(dir, 'output');
  writeFileSync(eventPath, '{}');
  const runCli = (extraEnv) => {
    const env = { ...process.env, ...extraEnv };
    for (const k of ['GITHUB_ACTIONS', 'GITHUB_OUTPUT', 'FORCE_SWIFT_HOST'])
      if (!(k in extraEnv)) delete env[k];
    env.GITHUB_EVENT_NAME = 'workflow_dispatch';
    env.GITHUB_EVENT_PATH = eventPath;
    env.SELECT_SWIFT_HOST = 'true';
    return spawnSync(process.execPath, [CLI_PATH], { cwd: dir, encoding: 'utf8', env });
  };
  try {
    const manual = runCli({ GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: outputPath });
    assert.equal(manual.status, 0, manual.stderr);
    assert.match(
      manual.stdout,
      /Swift host regressions: run=true reason=manual-full-inventory-selection/,
    );
    const outputs = readFileSync(outputPath, 'utf8');
    assert.match(outputs, /^host_regressions=true$/m);
    assert.match(outputs, /^selection_complete=true$/m);

    const forced = runCli({ FORCE_SWIFT_HOST: ' true ' });
    assert.equal(forced.status, 0, forced.stderr);
    assert.match(forced.stdout, /Swift host regressions: run=true reason=forced/);

    const missingOut = runCli({ GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: '' });
    assert.equal(missingOut.status, 1);
    assert.match(missingOut.stderr, /required checks must fail safe/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
