import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import {
  createNativeWarningClassifier,
  isNativeExternalWarning,
  verifyFollyArtifact,
} from '../native-warning-disposition.mjs';
import { createWarningMarkerScanner } from '../warning-marker-scanner.mjs';

const repository = process.env.OROT_WARNING_TEST_RN_ROOT ?? process.cwd();
const metadata = ' WARN  the transform cache was reset.';
const artifact = 'ReactNativeDependenciesHeaders.xcframework';
const slice = 'ios-arm64_x86_64-simulator';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'orot-native-warning-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

const folly = (products, header, line, column) =>
  `${products}/include/folly/${header}:${line}:${column}: warning: possible misuse of comma operator here [-Wcomma]`;

test('only exact known Folly locations and exact Metro notice are candidates', () => {
  for (const [header, line, column] of [
    ['Traits.h', 207, 61],
    ['Traits.h', 208, 22],
    ['Utility.h', 291, 61],
    ['lang/Exception.h', 773, 59],
    ['Memory.h', 106, 30],
    ['Memory.h', 106, 50],
    ['json/dynamic.h', 385, 19],
    ['json/dynamic.h', 390, 19],
    ['Conv.h', 1607, 44],
  ])
    assert.equal(
      isNativeExternalWarning(
        folly('/derived/Build/Products/Release-iphonesimulator', header, line, column),
      ),
      true,
    );
  assert.equal(isNativeExternalWarning(folly('/some/path', 'Memory.h', 106, 51)), false);
  assert.equal(isNativeExternalWarning(folly('/some/path', 'App.h', 106, 50)), false);
  assert.equal(
    isNativeExternalWarning(
      '/repo/App.mm:106:50: warning: possible misuse of comma operator here [-Wcomma]',
    ),
    false,
  );
  assert.equal(isNativeExternalWarning(folly('relative', 'Memory.h', 106, 50)), false);
  assert.equal(isNativeExternalWarning(metadata), true);
  assert.equal(isNativeExternalWarning(' WARN  a different resolver warning.'), false);
});

test('Folly needs matching physical stock artifact owner and two identical digests', (t) => {
  const root = temp(t);
  const repositoryRoot = join(root, 'repo');
  const products = join(root, 'derived/Build/Products/Release-iphonesimulator');
  const cacheRoot = join(root, 'Library/Caches/ReactNative/spm-artifacts/0.89.1');
  const cacheHeader = join(cacheRoot, 'debug', artifact, slice, 'Headers/folly/Memory.h');
  const officialHeader = join(
    repositoryRoot,
    'apps/mobile/ios/build/xcframeworks',
    artifact,
    slice,
    'Headers/folly/Memory.h',
  );
  const generatedHeader = join(products, 'include/folly/Memory.h');
  const content = 'synthetic exact-byte verification input\n';
  const sourceSHA256 = createHash('sha256').update(content).digest('hex');
  write(cacheHeader, content);
  write(generatedHeader, content);
  mkdirSync(dirname(officialHeader), { recursive: true });
  symlinkSync(cacheHeader, officialHeader);
  const origin = { repositoryRoot, products, cacheRoot, slice, header: 'Memory.h', sourceSHA256 };
  assert.equal(verifyFollyArtifact(origin), true);
  write(generatedHeader, 'different');
  assert.equal(verifyFollyArtifact(origin), false);
  write(generatedHeader, content);
  const wrongVersion = join(
    root,
    'Library/Caches/ReactNative/spm-artifacts/0.90.0/debug',
    artifact,
    slice,
    'Headers/folly/Memory.h',
  );
  write(wrongVersion, content);
  unlinkSync(officialHeader);
  symlinkSync(wrongVersion, officialHeader);
  assert.equal(verifyFollyArtifact(origin), false);
});

test('exact stock Metro notice requires current bundle and nonce map; unrelated warnings stay blocking', (t) => {
  const root = temp(t);
  const products = join(root, 'Build/Products/Release-iphonesimulator');
  const mapPath = join(root, 'current-unique.map');
  write(
    join(products, 'main.jsbundle'),
    `synthetic();\n//# sourceMappingURL=${basename(mapPath)}\n`,
  );
  write(mapPath, JSON.stringify({ version: 3, sources: [], names: [], mappings: '' }));
  const origins = [];
  const args = ['-derivedDataPath', root, '-configuration', 'Release', '-sdk', 'iphonesimulator'];
  const classify = createNativeWarningClassifier({
    repositoryRoot: repository,
    args,
    mapPath,
    reportOrigin: (origin) => origins.push(origin),
  });
  const scanner = createWarningMarkerScanner({ deferWarning: isNativeExternalWarning });
  scanner.scan(
    'stderr',
    Buffer.from(
      `${metadata}\n WARN  a different resolver warning.\n${folly('/unowned/Build/Products/Release-iphonesimulator', 'Memory.h', 106, 30)}\n`,
    ),
  );
  scanner.classifyDeferred(classify);
  assert.deepEqual(
    [scanner.occurrences, scanner.acceptedOccurrences, scanner.blockingOccurrences],
    [3, 1, 2],
  );
  assert.equal(origins.length, 1);
  assert.equal(origins[0].package, 'metro@0.88.2');
  write(join(products, 'main.jsbundle'), 'synthetic();\n//# sourceMappingURL=old.map\n');
  assert.equal(classify(metadata), false);
  assert.equal(
    createNativeWarningClassifier({ repositoryRoot: repository, args: [], mapPath })(metadata),
    false,
  );
});
