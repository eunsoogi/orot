import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  parseReactHeaderWarning,
  verifyOfficialHeaderCopy,
} from '../react-header-warning-disposition.mjs';
import {
  isSQLCipherStripNotice,
  matchesSQLCipherNotice,
} from '../sqlcipher-warning-disposition.mjs';
import { createWarningMarkerScanner } from '../warning-marker-scanner.mjs';
import { isNativeExternalWarning } from '../native-warning-disposition.mjs';

const headerPath = '/repo/apps/mobile/ios/build/xcframeworks/ReactHeadersTarget/include/React';
const umbrellaMessage =
  "umbrella header for module 'React' does not include header 'RCTRedBox2Controller+Internal.h'";
const primary = `${headerPath}/React-umbrella.h:224:1: warning: ${umbrellaMessage}`;
const caret = `    | \`- warning: ${umbrellaMessage}`;
const excerpt = [
  '222 | #import <React/RCTWebSocketModule.h>',
  '223 | #import <React/RCTWrapperViewController.h>',
  '224 | ',
];

function scanner() {
  return createWarningMarkerScanner({
    deferWarning: isNativeExternalWarning,
    deferSourceExcerpt: parseReactHeaderWarning,
  });
}
function scanLines(sc, channel, lines) {
  sc.scan(channel, Buffer.from(`${lines.join('\n')}\n`));
}
function counts(sc) {
  return [sc.occurrences, sc.acceptedOccurrences, sc.blockingOccurrences];
}

test('stock header diagnostics match only exact known position and message', () => {
  assert.equal(parseReactHeaderWarning(primary)?.omittedHeader, 'RCTRedBox2Controller+Internal.h');
  assert.ok(parseReactHeaderWarning(`${primary} [-Wincomplete-umbrella]`));
  assert.equal(parseReactHeaderWarning(primary.replace(':224:1:', ':225:1:')), null);
  assert.equal(
    parseReactHeaderWarning(primary.replace('RCTRedBox2Controller+Internal.h', '../app.h')),
    null,
  );
  const tagged = `${headerPath}/RCTReactTaggedView.h:29:21: warning: conflicting nullability specifier on parameter types, 'nonnull' conflicts with existing specifier 'nullable'`;
  const socket = `${headerPath}/RCTWebSocketModule.h:23:21: warning: pointer is missing a nullability type specifier (_Nonnull, _Nullable, or _Null_unspecified)`;
  assert.ok(parseReactHeaderWarning(tagged));
  assert.ok(parseReactHeaderWarning(socket));
  assert.ok(parseReactHeaderWarning(`${socket} [-Wnullability-completeness]`));
  assert.equal(parseReactHeaderWarning(`${tagged} unrelated`), null);
  assert.ok(
    parseReactHeaderWarning(
      "/repo/build/Build/Products/Release-iphoneos/include/React_RCTAppDelegate/RCTUIConfiguratorProtocol.h:40:28: warning: 'RCTRootView' is deprecated: This API will be removed along with the legacy architecture.",
    ),
  );
});

test('only exact adjacent same-stream source caret repeats follow verified primary disposition', () => {
  const sc = scanner();
  scanLines(sc, 'stderr', [primary, ...excerpt, caret]);
  sc.classifyDeferred((line) => line === primary);
  assert.deepEqual(counts(sc), [2, 2, 0]);
  for (const [prefix, channel, duplicate, verify] of [
    [[primary, ...excerpt], 'stdout', caret, true],
    [[primary, ...excerpt], 'stderr', caret.replace('| ', '|  '), true],
    [
      [primary, ...excerpt],
      'stderr',
      caret.replace('RCTRedBox2Controller+Internal.h', 'Another.h'),
      true,
    ],
    [[primary, '222 | ', '224 | '], 'stderr', caret, true],
    [[primary, ...excerpt, 'unrelated diagnostic'], 'stderr', caret, true],
    [[primary, ...excerpt], 'stderr', caret, false],
  ]) {
    const invalid = scanner();
    scanLines(invalid, 'stderr', prefix);
    scanLines(invalid, channel, [duplicate]);
    invalid.classifyDeferred((line) => verify && line === primary);
    assert.deepEqual(counts(invalid), verify ? [2, 1, 1] : [2, 0, 2]);
  }
  const orphan = scanner();
  scanLines(orphan, 'stderr', [caret]);
  orphan.classifyDeferred(() => true);
  assert.deepEqual(counts(orphan), [1, 0, 1]);
});

test('shared stock header verification checks exact cache owner, expected bytes and generated copy', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'orot-header-warning-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cacheRoot = join(root, 'stock');
  const cacheRelative = 'React.xcframework/ios-arm64/React.framework/Headers/React-umbrella.h';
  const cacheFile = join(cacheRoot, 'release', cacheRelative);
  const officialHeader = join(root, 'official', 'React-umbrella.h');
  const generatedHeader = join(root, 'generated', 'React-umbrella.h');
  const content = 'exact header fixture\n';
  for (const path of [cacheFile, generatedHeader]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  mkdirSync(dirname(officialHeader), { recursive: true });
  symlinkSync(cacheFile, officialHeader);
  const sourceSHA256 = createHash('sha256').update(content).digest('hex');
  const args = { generatedHeader, officialHeader, cacheRoot, cacheRelative, sourceSHA256 };
  assert.equal(verifyOfficialHeaderCopy(args)?.digest, sourceSHA256);
  assert.equal(verifyOfficialHeaderCopy({ ...args, cacheFlavor: 'debug' }), null);
  assert.equal(verifyOfficialHeaderCopy({ ...args, cacheFlavor: 'release' })?.digest, sourceSHA256);
  assert.equal(verifyOfficialHeaderCopy({ ...args, sourceSHA256: 'wrong hash' }), null);
  writeFileSync(generatedHeader, 'changed');
  assert.equal(verifyOfficialHeaderCopy(args), null);
});

test('SQLCipher signed copy notice matches exact invocation product and stock source path only', () => {
  const derived = '/repo/build-production';
  const products = `${derived}/Build/Products/Release-iphoneos`;
  const tool =
    '/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/bitcode_strip';
  const source = `${derived}/SourcePackages/artifacts/sqlcipher.swift/SQLCipher/SQLCipher.xcframework/ios-arm64/SQLCipher.framework/SQLCipher`;
  const target = `${products}/Orot.app/Frameworks/SQLCipher.framework/SQLCipher`;
  const line = `warning: not stripping binary because it is signed: ${source}${tool} ${source} -r -o ${target} (in target 'OrotMobile' from project 'OrotMobile')`;
  assert.ok(isSQLCipherStripNotice(line));
  assert.ok(matchesSQLCipherNotice(line, derived, products, tool));
  assert.equal(
    matchesSQLCipherNotice(line.replace(target, '/unowned/SQLCipher'), derived, products, tool),
    false,
  );
  assert.equal(
    matchesSQLCipherNotice(
      line.replaceAll('SQLCipher.framework', 'Other.framework'),
      derived,
      products,
      tool,
    ),
    false,
  );
  assert.equal(matchesSQLCipherNotice(line, '/different/build', products, tool), false);
  assert.equal(
    isSQLCipherStripNotice('warning: not stripping binary because it is signed: /repo/App'),
    false,
  );
});
