import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import {
  changeDeclaration,
  changeFields,
} from '../../conversationTools/changeDeclaration';
import { widestLiveCommonPolicy } from '../../voiceSettings/liveResponsesSettingsIdentity';
import { liveArgumentsNotRun } from '../liveArgumentsNotRun';
import { liveCommonCatalog } from '../liveConversationReadCatalog';
import { liveArgumentLimit } from '../stockLiveToolCatalog';
import { recordMarkers } from '../testSupport/everyLookupKind';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

const {
  health,
  records,
  memory,
  documents,
  summaries,
  conversations,
  research,
  recordSource,
  memorySource,
  recordingTranscript,
} = conversationToolIds;
const searches = ['public-web-search', 'europe-pmc-publication-search'];
const explicit = {
  fromInclusive: '2026-09-01T00:00:00.000Z',
  toExclusive: '2026-10-01T00:00:00.000Z',
  timeZone: 'UTC',
};
const long = (words: string) => words + '가'.repeat(1000 - words.length);

/** Inputs in the range of each tool that together use everything it declares. */
const accepted: Record<string, readonly object[]> = {
  [health]: [
    {
      days: 7,
      topics: ['sleep'],
      detail: 'daily',
      numeric: 'count:sleep_asleep,min,lt,360',
    },
    { window: { ...explicit, doseHistory: { page: 0, pageSize: 20 } } },
    {
      window: {
        ...explicit,
        doseHistory: { medicationName: '가'.repeat(400), page: 0, pageSize: 1 },
      },
    },
    { window: { ...explicit, heartRate: 'resting_heart_rate' } },
  ],
  [records]: [
    { query: 'synthetic', view: 'health_overview' },
    { query: long('Markersymptom ') },
  ],
  [memory]: [{ query: long('') }],
  [documents]: [{ query: long('') }],
  [summaries]: [{ query: '가'.repeat(240), cursor: 'synthetic' }],
  [conversations]: [{ query: '가'.repeat(240), cursor: 'synthetic' }],
  [research]: [{ query: '가'.repeat(240), cursor: 'synthetic' }],
  [recordSource]: [{ evidenceId: 'e123456789012' }],
  [memorySource]: [{ evidenceId: 'e1' }],
  [recordingTranscript]: [
    {
      query: long(''),
      title: '가'.repeat(200),
      recordedAt: 'yesterday',
      visit: '가'.repeat(200),
    },
  ],
  [changeDeclaration.name]: changeFields.properties.action.enum.flatMap(
    action =>
      changeFields.properties.item.enum.map(item => ({
        action,
        item,
        // Longer than what people say in one message.
        target: '가'.repeat(200),
        from: long(''),
        text: long(''),
      })),
  ),
  ...Object.fromEntries(
    generatedSaveDeclarations.map(({ name, parameters }) => [
      name,
      [{ target: parameters.properties.target.enum[0] }],
    ]),
  ),
  ...Object.fromEntries(
    searches.map(name => [name, [{ topics: ['sleep', 'stress'] }]]),
  ),
};

/** Values the declaration does not exclude, or that a model gets wrong. */
const refused: readonly (readonly [string, object])[] = [
  [health, { days: 0 }],
  [health, { days: '7' }],
  [health, { numeric: 'sleep under six hours' }],
  [health, { days: 7, window: explicit }],
  [health, { window: { ...explicit, timeZone: 'Synthetic/Nowhere' } }],
  ...[records, memory, documents, recordingTranscript].flatMap(
    name =>
      [
        [name, { query: ' ' }],
        [name, { query: '가'.repeat(1001) }],
        [name, {}],
      ] as const,
  ),
  ...[summaries, conversations, research].flatMap(
    name =>
      [
        [name, { query: '가'.repeat(241) }],
        [name, { query: 'synthetic', cursor: 'x'.repeat(65) }],
      ] as const,
  ),
  [recordSource, { evidenceId: 'source-1' }],
  [memorySource, { evidenceId: 'e1234567890123' }],
  [changeDeclaration.name, {}],
  [changeDeclaration.name, { action: 'replace', item: 'memory' }],
  [changeDeclaration.name, { action: 'save', item: 'document' }],
  ...generatedSaveDeclarations.map(
    ({ name }) => [name, { target: 'another' }] as const,
  ),
];

let store: Awaited<ReturnType<typeof lookupCallStore>>;
let call: Awaited<ReturnType<typeof openLookupCall>>;
beforeAll(async () => {
  store = await lookupCallStore();
}, 60_000);
beforeEach(async () => {
  call = await openLookupCall();
});
afterEach(() => call?.close());
afterAll(() => store?.close());

const catalog = liveCommonCatalog(widestLiveCommonPolicy);

test('every argument of every voice tool passes the first check of the app', () => {
  const { tools } = catalog.manifest;
  expect(Object.keys(accepted).sort()).toEqual(
    tools.map(({ name }) => name).sort(),
  );
  for (const { name, parameters } of tools) {
    const inputs = accepted[name]!;
    expect([...new Set(inputs.flatMap(input => Object.keys(input)))].sort()) //
      .toEqual(Object.keys(parameters.properties as object).sort());
    for (const input of inputs) {
      const plain = JSON.stringify(input);
      const escaped = plain.replace(/가/gu, '\\uac00');
      for (const args of [plain, escaped])
        expect([name, catalog.acceptsArguments(name, args)]) //
          .toEqual([name, true]);
      expect(utf8ByteLength(escaped)).toBeLessThan(liveArgumentLimit);
    }
  }
});

// The health read is run with its own records in `liveHealthCoverage`.
const reads = Object.entries(accepted).filter(
  ([name]) =>
    name !== health &&
    (name.startsWith('local-') || name.startsWith('artifact-')),
);
test.each(reads)(
  'a call runs every declared argument of %s',
  async (name, inputs) => {
    for (const input of inputs) {
      // An unknown source, page or period is an answer of the tool itself.
      const heard = await call.ask(name, input);
      expect(heard).toHaveProperty('items');
    }
  },
);

test('a Korean query of 1,000 characters finds its record', async () => {
  const query = long(`${recordMarkers.symptom_entry[0]!} `);
  const { items } = await call.ask(records, { query });
  expect(JSON.stringify(items)).toContain(recordMarkers.symptom_entry[0]);
});

test.each(refused)(
  'a call answers %s that %j did not run',
  async (name, input) => {
    expect(await call.receive(name, JSON.stringify(input))).toBe(
      liveArgumentsNotRun,
    );
  },
);

test('the model can correct the arguments after the answer', async () => {
  const marker = recordMarkers.symptom_entry[0]!;
  await call.receive(records, '{"query":""}');
  const { items } = await call.ask(records, { query: marker });
  expect(JSON.stringify(items)).toContain(marker);
});
