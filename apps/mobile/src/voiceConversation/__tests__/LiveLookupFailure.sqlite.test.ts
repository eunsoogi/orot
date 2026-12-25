import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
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
import { recordMarkers } from '../testSupport/everyLookupKind';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

const { records, memory } = conversationToolIds;
const questions = [
  { tool: records, query: recordMarkers.symptom_entry[0]! },
  { tool: memory, query: savedMemoryWords.statement },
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

test.each(questions)(
  'a failed search tells the voice model that it is unavailable: $tool',
  async ({ tool, query }) => {
    jest
      .mocked(localE5NativeBackend.embedBatch)
      .mockRejectedValue(new Error('Synthetic index failure'));
    const answer = await call.ask(tool, { query });
    expect(answer).toMatchObject({
      items: [],
      complete: false,
      unavailable: true,
    });
  },
);

test.each(questions)(
  'a search that finds nothing does not say that it is unavailable: $tool',
  async ({ tool, query }) => {
    const empty = await openMigratedConnection(
      createHealthEvidenceTestDatabase(':memory:'),
    );
    try {
      const settled = settledTestConnection(empty.database);
      const database = guardedNativeDatabase(
        settled,
        undefined,
        settled.transactionWithSettlement,
      );
      await createConversationArtifactStorage(database).currentGeneration();
      const repository = createRecordRepository(database);
      await completeCanonicalLocalStorageSetup(
        database,
        repository,
        () => true,
      );
      ownLookupDatabase(database, repository);
      const answer = await call.ask(tool, { query });
      expect(answer.items).toEqual([]);
      expect(answer).not.toHaveProperty('unavailable');
    } finally {
      empty.close();
    }
  },
);
