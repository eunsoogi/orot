import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { generate } from './generated-swift-constants.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const nativeFile = 'apps/mobile/ios/OrotMobile/LiveStockHealthAttestation.swift';
const start = '    // BEGIN GENERATED CHAT HEALTH DESCRIPTOR';
const end = '    // END GENERATED CHAT HEALTH DESCRIPTOR';
const stock = 'apps/mobile/src/conversationTools/healthContextToolDefinition.ts';
const catalog = 'apps/mobile/src/conversationTools/appDataReads.ts';
const declarations = 'apps/mobile/src/conversationTools/conversationToolDeclarations.ts';
const numeric = 'apps/mobile/src/healthEvidence/healthContext/numericRequest.ts';
const topics = 'apps/mobile/src/healthEvidence/healthContext/types.ts';
const guide = 'packages/agent-runtime/src/multiAgent/guidedSchema.ts';
const readFile = 'apps/mobile/ios/OrotMobile/LiveCommonToolCatalog.swift';
const readStart = '    // BEGIN GENERATED LIVE READ CATALOG';
const readEnd = '    // END GENERATED LIVE READ CATALOG';
const reads = 'apps/mobile/src/conversationTools/conversationReadDeclarations.ts';
const saveFile = 'apps/mobile/ios/OrotMobile/LiveCommonSaveCatalog.swift';
const saveStart = '    // BEGIN GENERATED LIVE SAVE CATALOG';
const saveEnd = '    // END GENERATED LIVE SAVE CATALOG';
const saves = 'apps/mobile/src/conversationTools/generatedSaveDeclarations.ts';
const statements = 'apps/mobile/src/conversationTools/statementSaveDeclarations.ts';
const readOrder = [
  ['local-personal-records', 'personal_record'],
  ['local-reviewed-memory', 'reviewed_memory'],
  ['local-medical-documents', 'personal_record'],
  ['local-generated-artifacts', 'generated_artifact'],
  ['local-conversation-artifacts', 'generated_artifact'],
  ['local-research-artifacts', 'generated_artifact'],
  ['artifact-personal-source', 'personal_record'],
  ['artifact-reviewed-memory-source', 'reviewed_memory'],
  ['local-saved-recording-transcript', 'personal_record'],
];

function load(rootPath, file, dependencies = {}) {
  const source = readFileSync(join(rootPath, file), 'utf8');
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: file,
    reportDiagnostics: true,
  });
  if (diagnostics.length) throw new Error('Unable to compile stock descriptor input: ' + file);
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require(name) {
      if (!Object.hasOwn(dependencies, name))
        throw new Error('Unexpected descriptor dependency: ' + name);
      return dependencies[name];
    },
  });
  return exports;
}

/** The shared descriptions that each stock declaration takes its text from. */
const described = (rootPath) => ({
  './conversationToolDeclarations': load(rootPath, declarations),
});

/** A common-tools-v4 read: the wire declaration that a Jest drift
 * test proves equal to the stock Conversation tool. Parameters are wire form. */
function readEntry([id, sourceKind]) {
  return Object.freeze({
    id,
    sourceKind,
    execution: 'local_read_only',
    definition(rootPath) {
      const declaration = load(
        rootPath,
        reads,
        described(rootPath),
      ).conversationReadDeclarations.find(({ name }) => name === id);
      return (
        declaration && {
          id: declaration.name,
          sourceKind: declaration.sourceKind,
          execution: 'local_read_only',
          description: declaration.description,
          parameters: declaration.parameters,
        }
      );
    },
  });
}

/**
 * The Live native catalog, in registration order. Each entry names the stock
 * Conversation definition that the JS registration also uses, so adding a
 * tool is a data change here plus its native result kind.
 */
export const liveNativeCatalog = Object.freeze([
  Object.freeze({
    id: 'local-health-context',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    definition: (rootPath) =>
      load(rootPath, stock, {
        ...described(rootPath),
        './appDataReads': load(rootPath, catalog, described(rootPath)),
        '../healthEvidence/healthContext/numericRequest': load(rootPath, numeric),
        '../healthEvidence/healthContext/types': load(rootPath, topics),
      }).healthContextToolDefinition('rag'),
  }),
  ...readOrder.map(readEntry),
]);

function sortedJson(value) {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}

/** Use the stock Conversation declaration and the same parameter adapter as the JS native registration. */
export function liveDescriptorBytes(rootPath, entry) {
  const definition = entry.definition(rootPath);
  if (
    !definition ||
    definition.id !== entry.id ||
    definition.sourceKind !== entry.sourceKind ||
    definition.execution !== entry.execution
  )
    throw new Error(
      'The Stock Conversation ' + entry.id + ' descriptor changed identity or scope.',
    );
  const parameters =
    definition.parameters ?? load(rootPath, guide).guidedSchema(definition.inputSchema);
  return Buffer.from(
    sortedJson({ name: definition.id, description: definition.description, parameters }),
    'utf8',
  );
}

export function chatHealthDescriptorBytes(rootPath) {
  return liveDescriptorBytes(rootPath, liveNativeCatalog[0]);
}

/** The v4 read descriptors, in registration order, as one JSON array. */
export function liveReadCatalogBytes(rootPath) {
  const descriptors = liveNativeCatalog
    .slice(1)
    .map((entry) => JSON.parse(liveDescriptorBytes(rootPath, entry)));
  return Buffer.from(sortedJson(descriptors), 'utf8');
}

/** The saves of the user's words, then of a stored original, from the entries
 * the text actions use. */
export function liveSaveCatalogBytes(rootPath) {
  const { guidedSchema } = load(rootPath, guide);
  const spoken = load(rootPath, statements, described(rootPath)).statementSaveDeclarations.map(
    ({ name, description, inputSchema }) => ({
      name,
      description,
      parameters: guidedSchema(inputSchema),
    }),
  );
  return Buffer.from(
    sortedJson([
      ...spoken,
      ...load(rootPath, saves, described(rootPath)).generatedSaveDeclarations,
    ]),
    'utf8',
  );
}

/** Keep the v5 addition sourced from the same definitions as Conversation. */
export function liveSearchCatalogBytes(rootPath) {
  const queryPath = 'apps/mobile/src/agent/execution/publicWebQuery.ts';
  const definitions = load(
    rootPath,
    'apps/mobile/src/aiFeatures/integration/publicSearchToolDefinitions.ts',
    {
      '../../conversationTools/conversationToolDeclarations': load(rootPath, declarations),
      '../../agent/execution/publicWebQuery': load(rootPath, queryPath),
    },
  ).publicSearchToolDefinitions;
  const { guidedSchema } = load(rootPath, guide);
  return Buffer.from(
    sortedJson(
      definitions.map(({ id, description, inputSchema }) => ({
        name: id,
        description,
        parameters: guidedSchema(inputSchema),
      })),
    ),
    'utf8',
  );
}

/** The v4 read catalog constants, generated like the stock health descriptor. */
export function expectedReadFile(rootPath) {
  return generate(
    readFileSync(join(rootPath, readFile), 'utf8'),
    [readStart, readEnd],
    liveReadCatalogBytes(rootPath),
    ['readDigest', 'readBytes'],
    'Generated from the stock Conversation read declarations; do not edit.',
  );
}

export function expectedSaveFile(rootPath) {
  return generate(
    readFileSync(join(rootPath, saveFile), 'utf8'),
    [saveStart, saveEnd],
    liveSaveCatalogBytes(rootPath),
    ['saveDigest', 'saveBytes'],
    'Generated from the stock Conversation save declarations; do not edit.',
  );
}

/** Regenerate only the exact Swift data constants; never rewrite the transport implementation. */
export function expectedNativeFile(rootPath) {
  const native = readFileSync(join(rootPath, nativeFile), 'utf8');
  const health = generate(
    native,
    [start, end],
    chatHealthDescriptorBytes(rootPath),
    ['stockDigest', 'stockBytes'],
    'Generated from the stock Conversation contract; do not edit.',
  );
  const { expected } = generate(
    health.expected,
    ['    // BEGIN GENERATED LIVE SEARCH CATALOG', '    // END GENERATED LIVE SEARCH CATALOG'],
    liveSearchCatalogBytes(rootPath),
    ['searchDigest', 'searchBytes'],
    'Generated from the stock Conversation search definitions; do not edit.',
  );
  return { current: native, expected };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = [
    [nativeFile, expectedNativeFile(root)],
    [readFile, expectedReadFile(root)],
    [saveFile, expectedSaveFile(root)],
  ];
  if (process.argv[2] === '--write')
    for (const [file, { expected }] of files) writeFileSync(join(root, file), expected);
  else if (process.argv[2] === '--check') {
    if (files.some(([, { current, expected }]) => current !== expected))
      throw new Error(
        'Regenerate the Swift descriptor: node scripts/ci/live-stock-health-attestation.mjs --write',
      );
  } else throw new Error('Expected --check or --write.');
}
