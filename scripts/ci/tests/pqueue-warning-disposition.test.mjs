import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  createHermesWarningClassifier,
  isHermesUndeclaredWarning,
  metroSourceMap,
} from '../pqueue-warning-disposition.mjs';
import { officialPnpmOwner, readOfficialPnpmGraph } from '../official-pnpm-warning-owner.mjs';
import { createWarningMarkerScanner } from '../warning-marker-scanner.mjs';

// Isolated proof may read separate already-installed official graph roots; the actual build
// disposition always resolves both package sources from the same repository.
const metroRoot = process.env.OROT_WARNING_TEST_RN_ROOT ?? process.cwd();
const queueRoot = process.env.OROT_WARNING_TEST_QUEUE_ROOT ?? process.cwd();
const sourcePath = resolve(
  queueRoot,
  'node_modules/.pnpm/p-queue@6.6.2/node_modules/p-queue/dist/index.js',
);
const source = readFileSync(sourcePath, 'utf8');
const graph = readOfficialPnpmGraph(queueRoot, metroRoot);
const { Consumer, fromRawMappings } = metroSourceMap(metroRoot);

function fixture(
  t,
  {
    owner = sourcePath,
    mappedSource = source,
    mapName = 'owned.map',
    writeMap = true,
    mappings = [
      [1, 0, 91, 16],
      [2, 0, 118, 27],
      [3, 0, 125, 12],
    ],
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-pqueue-warning-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bundlePath = join(directory, 'main.jsbundle');
  const mapPath = join(directory, mapName);
  const actualOwner = owner === 'app' ? join(directory, 'app.js') : owner;
  if (owner === 'app') writeFileSync(actualOwner, mappedSource);
  const code = 'clearInterval(id);\nsetInterval(fn, 10);\nclearInterval(id);';
  writeFileSync(bundlePath, `${code}\n//# sourceMappingURL=${basename(mapPath)}\n`);
  if (writeMap) {
    const map = fromRawMappings([
      { path: actualOwner, source: mappedSource, code, map: mappings },
    ]).toString();
    writeFileSync(mapPath, map);
  }
  const origins = [];
  const classify = createHermesWarningClassifier({
    mapPath,
    graph,
    Consumer,
    reportOrigin: (origin) => origins.push(origin),
  });
  const warning = (line, column, token) =>
    `${bundlePath}:${line}:${column}: warning: the variable "${token}" was not declared in anonymous function`;
  return { bundlePath, mapPath, classify, warning, origins };
}

test('stock p-queue exact mapped timer warnings accepted, first-party identical warnings rejected', (t) => {
  const stock = fixture(t);
  assert.equal(stock.classify(stock.warning(1, 1, 'clearInterval')), true);
  assert.equal(stock.classify(stock.warning(2, 1, 'setInterval')), true);
  assert.equal(stock.classify(stock.warning(3, 1, 'clearInterval')), true);
  const application = fixture(t, { owner: 'app' });
  assert.equal(application.classify(application.warning(1, 1, 'clearInterval')), false);
  assert.equal(application.classify(application.warning(2, 1, 'setInterval')), false);
  assert.equal(application.origins.length, 0);
  assert.equal(stock.origins.length, 3);
  assert.equal(
    stock.origins[0].packageSource,
    'node_modules/.pnpm/p-queue@6.6.2/node_modules/p-queue/dist/index.js',
  );
  assert.equal(stock.origins[0].accepted, true);
  assert.equal(stock.origins[0].packageName, 'p-queue');
  assert.match(stock.origins[0].registryIntegrity, /^sha512-/);
  assert.match(stock.origins[0].bundleSHA256, /^[0-9a-f]{64}$/);
  assert.match(stock.origins[0].mapSHA256, /^[0-9a-f]{64}$/);
});
test('official package owner requires matching registry resolution, snapshot and no patch or link', () => {
  const owner = officialPnpmOwner(graph, sourcePath);
  assert.ok(owner);
  const identity = `${owner.packageName}@${owner.packageVersion}`;
  for (const alter of [
    (copy) => {
      delete copy.canonical.packages[identity];
    },
    (copy) => {
      copy.installed.packages[identity].resolution = { integrity: 'sha512-invalid' };
    },
    (copy) => {
      copy.canonical.packages[identity].resolution = {
        integrity: owner.registryIntegrity,
        tarball: 'file:local.tgz',
      };
    },
    (copy) => {
      copy.installed.packages[identity].resolution = {
        directory: 'packages/local',
        type: 'directory',
      };
    },
    (copy) => {
      copy.installed.snapshots = {};
    },
    (copy) => {
      copy.canonical.patchedDependencies = { [identity]: 'patch' };
    },
    (copy) => {
      copy.installed.patchedDependencies = { [identity]: 'patch' };
    },
    (copy) => {
      copy.workspace.patchedDependencies = { [owner.packageName]: 'patch' };
    },
  ]) {
    const copy = structuredClone(graph);
    alter(copy);
    assert.equal(officialPnpmOwner(copy, sourcePath), null);
  }
  assert.equal(officialPnpmOwner(graph, fileURLToPath(import.meta.url)), null);
});
test('stale patched and arbitrary virtual folders are not the current pnpm owner', (t) => {
  const packageRoot = realpathSync(mkdtempSync(join(tmpdir(), 'orot-pnpm-owner-test-')));
  t.after(() => rmSync(packageRoot, { recursive: true, force: true }));
  const owner = officialPnpmOwner(graph, sourcePath);
  assert.ok(owner);
  const { packageName: name, packageVersion: version } = owner;
  const fixtureGraph = { ...graph, packageRoot };
  const addFolder = (suffix) => {
    const directory = join(packageRoot, `${name}@${version}${suffix}`, 'node_modules', name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, version }));
    const file = join(directory, 'index.js');
    writeFileSync(file, source);
    return { directory, file };
  };
  const stock = addFolder('');
  // Actual stale folder shape observed after the official patch removal on Mac.
  const patched = addFolder(
    '_patch_hash=4103539d89883652925f16f1ef9d51cb26dcbeb5f91260b7c74306825cf797ab',
  );
  const arbitrary = addFolder('_unsupported');
  mkdirSync(join(packageRoot, 'node_modules'), { recursive: true });
  const activeLink = join(packageRoot, 'node_modules', name);
  symlinkSync(stock.directory, activeLink);
  assert.ok(officialPnpmOwner(fixtureGraph, stock.file));
  assert.equal(officialPnpmOwner(fixtureGraph, patched.file), null);
  assert.equal(officialPnpmOwner(fixtureGraph, arbitrary.file), null);
  unlinkSync(activeLink);
  symlinkSync(patched.directory, activeLink);
  assert.equal(officialPnpmOwner(fixtureGraph, patched.file), null);
});
test('missing, stale, malformed, changed-content and wrong-position evidence fail closed', (t) => {
  const missing = fixture(t, { writeMap: false });
  assert.equal(missing.classify(missing.warning(1, 1, 'clearInterval')), false);
  const stale = fixture(t);
  writeFileSync(stale.bundlePath, 'clearInterval(id);\n//# sourceMappingURL=old.map\n');
  assert.equal(stale.classify(stale.warning(1, 1, 'clearInterval')), false);
  const malformed = fixture(t);
  writeFileSync(malformed.mapPath, 'invalid');
  assert.equal(malformed.classify(malformed.warning(1, 1, 'clearInterval')), false);
  const changed = fixture(t, { mappedSource: `${source}\nchanged` });
  assert.equal(changed.classify(changed.warning(1, 1, 'clearInterval')), false);
  const wrongLocation = fixture(t, { mappings: [[1, 0, 90, 16]] });
  assert.equal(wrongLocation.classify(wrongLocation.warning(1, 1, 'clearInterval')), false);
  const stock = fixture(t);
  assert.equal(stock.classify(stock.warning(1, 2, 'clearInterval')), false);
  assert.equal(stock.classify(stock.warning(1, 1, 'setInterval')), false);
  assert.equal(stock.classify(stock.warning(4, 1, 'setInterval')), false);
  assert.equal(stock.classify(stock.warning(1, 1, 'clearTimeout')), false);
});
test('source-proven official non-accepted diagnostics remain blocking', (t) => {
  const stock = fixture(t, { mappings: [[1, 0, 90, 16]] });
  const warning = stock
    .warning(1, 1, 'clearInterval')
    .replace('anonymous function', 'function "other"');
  assert.equal(isHermesUndeclaredWarning(warning), true);
  const scanner = createWarningMarkerScanner({ deferWarning: isHermesUndeclaredWarning });
  scanner.scan('stderr', Buffer.from(`${warning}\n`));
  scanner.classifyDeferred(stock.classify);
  assert.equal(stock.origins.length, 1);
  assert.equal(stock.origins[0].accepted, false);
  assert.equal(scanner.blockingOccurrences, 1);
});
test('deferred classification preserves marker totals and independent warnings', (t) => {
  const stock = fixture(t);
  const scanner = createWarningMarkerScanner({ deferWarning: isHermesUndeclaredWarning });
  const timer = stock.warning(1, 1, 'clearInterval');
  scanner.scan('stderr', Buffer.from(timer.slice(0, 25)));
  scanner.scan(
    'stderr',
    Buffer.from(`${timer.slice(25)}\napplication.swift:1:1: warning: own defect\n`),
  );
  scanner.scan(
    'stdout',
    Buffer.from(
      '2027-01-02 20:00:00.000 appintentsmetadataprocessor[1:2] warning: Metadata extraction skipped, no AppIntents.framework dependency found\n',
    ),
  );
  assert.deepEqual(
    [scanner.occurrences, scanner.acceptedOccurrences, scanner.blockingOccurrences],
    [3, 1, 2],
  );
  scanner.classifyDeferred(stock.classify);
  assert.deepEqual(
    [scanner.occurrences, scanner.acceptedOccurrences, scanner.blockingOccurrences],
    [3, 2, 1],
  );
  scanner.classifyDeferred(stock.classify);
  assert.equal(scanner.blockingOccurrences, 1);
});
test('command output remains raw and nonzero status remains blocking', () => {
  const gate = fileURLToPath(new URL('../fail-on-warning.mjs', import.meta.url));
  const warning =
    '/tmp/main.jsbundle:1:1: warning: the variable "clearInterval" was not declared in anonymous function';
  const child = spawnSync(
    process.execPath,
    [
      gate,
      '--',
      process.execPath,
      '-e',
      `console.error(${JSON.stringify(warning)}); process.exitCode = 7`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(child.status, 7);
  assert.ok(child.stderr.split('\n').includes(warning));
  const counts = /occurrences=(\d+) accepted=0 blocking=(\d+) child_status=7/.exec(child.stderr);
  assert.ok(counts);
  assert.equal(counts[1], counts[2]);
  assert.ok(Number(counts[1]) >= 1);
});
