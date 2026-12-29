import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import { setDeviceLocked } from '../testSupport/mockLookupCallOwners';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { ownLookupDatabase } from '../../memory/testSupport/ownLookupDatabase';
import { localE5NativeBackend } from '../../rag/localE5NativeBackend';
import { savedMemoryWords } from '../../memory/testSupport/savedMemoryWords';
import {
  recordingTitle,
  recordMarkers,
  researchMarker,
} from '../testSupport/everyLookupKind';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

const {
  records,
  memory,
  documents,
  summaries,
  conversations,
  research,
  recordingTranscript,
} = conversationToolIds;
const recording = {
  query: recordMarkers.transcript_segment[0]!,
  title: recordingTitle,
};
/** Every lookup of a call that searches saved data, and a table it reads. */
const lookups = [
  {
    tool: records,
    input: { query: recordMarkers.symptom_entry[0]! },
    table: 'symptom_entries',
  },
  {
    tool: memory,
    input: { query: savedMemoryWords.statement },
    table: 'agent_memory_records',
  },
  {
    tool: documents,
    input: { query: recordMarkers.evidence_span[0]! },
    table: 'evidence_spans',
  },
  {
    tool: recordingTranscript,
    input: recording,
    table: 'transcript_segments',
  },
  {
    tool: summaries,
    input: { query: savedMemoryWords.dailyReport },
    table: 'symptom_summary_runs',
  },
  {
    tool: conversations,
    input: { query: savedMemoryWords.typedAnswer },
    table: 'conversation_artifacts',
  },
  {
    tool: research,
    input: { query: researchMarker },
    table: 'research_artifacts',
  },
];
const unavailable = { items: [], complete: false, unavailable: true };

let store: Awaited<ReturnType<typeof lookupCallStore>>;
let call: Awaited<ReturnType<typeof openLookupCall>>;
beforeAll(async () => {
  store = await lookupCallStore();
}, 60_000);
beforeEach(async () => {
  call = await openLookupCall();
});
afterEach(() => {
  setDeviceLocked(false);
  call?.close();
});
afterAll(() => store?.close());

type SqlReader = { prepare(sql: string): unknown };

/** Every read of one table fails below the app's own database guards. */
async function whileReadsFail<T>(
  table: string,
  run: () => Promise<T>,
  onFailure = () => {},
) {
  const { DatabaseSync } = jest.requireActual<{
    DatabaseSync: { prototype: SqlReader };
  }>('node:sqlite');
  const prepare = DatabaseSync.prototype.prepare;
  const reads = new RegExp(`^\\s*(SELECT|WITH)\\b.*\\b${table}\\b`, 'isu');
  let failures = 0;
  const spy = jest
    .spyOn(DatabaseSync.prototype, 'prepare')
    .mockImplementation(function (this: SqlReader, sql) {
      if (!reads.test(sql)) return prepare.call(this, sql);
      failures += 1;
      onFailure();
      throw new Error('Synthetic read failure');
    });
  try {
    return await run();
  } finally {
    spy.mockRestore();
    expect(failures).toBeGreaterThan(0);
  }
}

test.each([
  ...lookups,
  // The list of saved recordings is read before any transcript.
  { tool: recordingTranscript, input: recording, table: 'source_records' },
])(
  'a failed read of $table tells the voice model that $tool is unavailable',
  async ({ tool, input, table }) => {
    expect(
      await whileReadsFail(table, () => call.ask(tool, input)),
    ).toMatchObject(unavailable);
    const again = await call.ask(tool, input);
    expect(again.items).not.toEqual([]);
    expect(again).not.toHaveProperty('unavailable');
  },
);

test.each(lookups.slice(0, 2))(
  'a failed ranking tells the voice model that $tool is unavailable',
  async ({ tool, input }) => {
    jest
      .mocked(localE5NativeBackend.embedBatch)
      .mockRejectedValueOnce(new Error('Synthetic index failure'));
    expect(await call.ask(tool, input)).toMatchObject(unavailable);
  },
);

test.each([
  { how: 'stopped request', stop: () => call.cancel() },
  { how: 'locked device', stop: () => setDeviceLocked(true) },
])('a read that fails after a $how sends nothing', async ({ stop }) => {
  const [saved] = lookups.filter(({ tool }) => tool === summaries);
  await expect(
    whileReadsFail(saved!.table, () => call.ask(summaries, saved!.input), stop),
  ).rejects.toThrow('The call sent no result');
});

describe('with nothing saved', () => {
  let empty: Awaited<ReturnType<typeof openMigratedConnection>>;
  beforeAll(async () => {
    empty = await openMigratedConnection(
      createHealthEvidenceTestDatabase(':memory:'),
    );
    const settled = settledTestConnection(empty.database);
    const database = guardedNativeDatabase(
      settled,
      undefined,
      settled.transactionWithSettlement,
    );
    await createConversationArtifactStorage(database).currentGeneration();
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    ownLookupDatabase(database, repository);
  });
  afterAll(() => {
    empty?.close();
    ownLookupDatabase(store.database, store.records);
  });

  test.each(lookups.filter(({ tool }) => tool !== recordingTranscript))(
    'an empty result of $tool does not say that it is unavailable',
    async ({ tool, input }) => {
      const answer = await call.ask(tool, input);
      expect(answer.items).toEqual([]);
      expect(answer).not.toHaveProperty('unavailable');
    },
  );

  // The person named one recording. That it is not there is the answer, and
  // the tool tells the model to call it unavailable, never silent.
  test('a named recording that is not saved is unavailable, not empty', async () => {
    expect(await call.ask(recordingTranscript, recording)).toMatchObject(
      unavailable,
    );
  });
});
