import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  chatHealthDescriptorBytes,
  expectedNativeFile,
  expectedReadFile,
  expectedSaveFile,
  liveDescriptorBytes,
  liveReadCatalogBytes,
  liveSaveCatalogBytes,
  liveSearchCatalogBytes,
  liveNativeCatalog,
} from '../live-stock-health-attestation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const stock = 'apps/mobile/src/conversationTools/healthContextToolDefinition.ts';
const catalog = 'apps/mobile/src/conversationTools/appDataReads.ts';
const declarations = 'apps/mobile/src/conversationTools/conversationToolDeclarations.ts';
const numeric = 'apps/mobile/src/healthEvidence/healthContext/numericRequest.ts';
const topics = 'apps/mobile/src/healthEvidence/healthContext/types.ts';
const guide = 'packages/agent-runtime/src/multiAgent/guidedSchema.ts';
const searchDefinitions = 'apps/mobile/src/aiFeatures/integration/publicSearchToolDefinitions.ts';
const publicTopics = 'apps/mobile/src/agent/execution/publicWebQuery.ts';
const native = 'apps/mobile/ios/OrotMobile/LiveStockHealthAttestation.swift';

test('the build uses the exact regenerated stock declaration and attestation', () => {
  const result = expectedNativeFile(root);
  assert.equal(result.current, result.expected);
  const generated = JSON.parse(chatHealthDescriptorBytes(root));
  assert.equal(generated.name, 'local-health-context');
  assert.deepEqual(generated.parameters.properties.window.properties.doseHistory.required, [
    'page',
    'pageSize',
  ]);
  assert.equal(generated.parameters.properties.numeric.type, 'string');
  const project = readFileSync(
    join(root, 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj'),
    'utf8',
  );
  assert.match(project, /Verify generated Chat health descriptor[^]*?Sources/);
  for (const input of [catalog, declarations, numeric])
    assert.ok(project.includes(input.replace('apps/mobile/', '$(SRCROOT)/../')));
  assert.match(project, /verify-live-stock-health-attestation\.sh/);
  assert.match(project, /liveConversationReadDeclarations\.ts[^]*?LiveCommonToolCatalog\.swift/);
});

test('the v4 read catalog is the exact regenerated declaration list, in policy order', () => {
  const result = expectedReadFile(root);
  assert.equal(result.current, result.expected);
  const reads = JSON.parse(liveReadCatalogBytes(root));
  assert.deepEqual(
    reads.map(({ name }) => name),
    liveNativeCatalog.slice(1).map(({ id }) => id),
  );
  for (const read of reads)
    assert.deepEqual(Object.keys(read).sort(), ['description', 'name', 'parameters']);
});

test('the save catalog is the exact regenerated list of statement and stored-original saves', () => {
  const result = expectedSaveFile(root);
  assert.equal(result.current, result.expected);
  assert.deepEqual(
    JSON.parse(liveSaveCatalogBytes(root)).map(({ name }) => name),
    [
      'save-ordinary-conversation-memory',
      'save-past-health-history',
      'remember-prior-user-statement',
      'remember-current-user-statement',
      'remember-conversation-answer',
      'remember-daily-report',
      'remember-possibilities-report',
      'remember-health-summary',
      'remember-visit-questions',
    ],
  );
  const project = readFileSync(
    join(root, 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj'),
    'utf8',
  );
  assert.match(
    project,
    /generatedSaveDeclarations\.ts[^]*?statementSaveDeclarations\.ts[^]*?LiveCommonSaveCatalog\.swift/,
  );
});

test('a stock schema edit invalidates the checked native artifact until regeneration', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'live-stock-attestation-'));
  try {
    for (const path of [
      stock,
      catalog,
      declarations,
      topics,
      numeric,
      guide,
      native,
      searchDefinitions,
      publicTopics,
    ]) {
      mkdirSync(dirname(join(fixture, path)), { recursive: true });
      cpSync(join(root, path), join(fixture, path));
    }
    // The read identities come from the Conversation tool declarations.
    const identities = readFileSync(join(fixture, declarations), 'utf8');
    const renamed = identities.replace("'local-health-context'", "'other'");
    assert.notEqual(renamed, identities);
    writeFileSync(join(fixture, declarations), renamed);
    assert.throws(() => expectedNativeFile(fixture), /changed identity or scope/);
    writeFileSync(join(fixture, declarations), identities);
    const original = readFileSync(join(fixture, stock), 'utf8');
    const changed = original.replace(
      'Positive local calendar days',
      'Positive relative calendar days',
    );
    assert.notEqual(changed, original);
    writeFileSync(join(fixture, stock), changed);
    const generated = expectedNativeFile(fixture);
    assert.notEqual(generated.current, generated.expected);
    writeFileSync(join(fixture, native), generated.expected);
    const fresh = expectedNativeFile(fixture);
    assert.equal(fresh.current, fresh.expected);
    const numericSource = readFileSync(join(fixture, numeric), 'utf8');
    const changedNumeric = numericSource.replace('Use computed facts.', 'Use only computed facts.');
    assert.notEqual(changedNumeric, numericSource);
    writeFileSync(join(fixture, numeric), changedNumeric);
    assert.notEqual(expectedNativeFile(fixture).expected, fresh.current);
    // Explicit allowlisting does not give dependencies access to Node modules.
    writeFileSync(join(fixture, numeric), numericSource + '\nrequire("node:fs");\n');
    assert.throws(() => expectedNativeFile(fixture), /Unexpected descriptor dependency: node:fs/);
    writeFileSync(join(fixture, numeric), numericSource);
    const terms = readFileSync(join(fixture, publicTopics), 'utf8');
    const changedTerms = terms.replace('general_health', 'general_wellness');
    assert.notEqual(terms, changedTerms);
    writeFileSync(join(fixture, publicTopics), changedTerms);
    assert.notEqual(expectedNativeFile(fixture).expected, fresh.current);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('the native registry names exactly the generated catalog, in order', () => {
  const registry = readFileSync(
    join(root, 'apps/mobile/ios/OrotMobile/LiveCommonSaveCatalog.swift'),
    'utf8',
  );
  const names = [...registry.matchAll(/^\s+case \w+ = "([a-z0-9-]+)"$/gmu)].map(([, name]) => name);
  assert.deepEqual(names, [
    ...liveNativeCatalog.map(({ id }) => id),
    ...JSON.parse(liveSaveCatalogBytes(root)).map(({ name }) => name),
    ...JSON.parse(liveSearchCatalogBytes(root)).map(({ name }) => name),
  ]);
  for (const entry of liveNativeCatalog)
    assert.equal(JSON.parse(liveDescriptorBytes(root, entry)).name, entry.id);
});

test('a catalog entry whose stock definition changes identity is refused', () => {
  const [health] = liveNativeCatalog;
  for (const changed of [
    { id: 'local-personal-records' },
    { sourceKind: 'reviewed_memory' },
    { execution: 'external_read_only' },
  ])
    assert.throws(
      () => liveDescriptorBytes(root, { ...health, ...changed }),
      /changed identity or scope/,
    );
});
