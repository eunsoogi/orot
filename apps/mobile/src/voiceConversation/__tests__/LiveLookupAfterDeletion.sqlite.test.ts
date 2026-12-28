import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../../memory/testSupport/mockLookupStorage';
import '../testSupport/mockLookupCallOwners';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { openLocalCurrentHistoryDeletion } from '../../manualHistory/localRepository';
import { savedMemoryWords } from '../../memory/testSupport/savedMemoryWords';
import { deleteExactAgentMemory } from '../../storage/agentMemoryExactDeletion';
import { SqlCipherVectorStore } from '../../storage/sqlCipherVectorStore';
import { recordMarkers } from '../testSupport/everyLookupKind';
import { lookupCallStore } from '../testSupport/lookupCallStore';
import { openLookupCall } from '../testSupport/openLookupCall';

type Write = {
  readonly vector: number[];
  readonly document: Parameters<SqlCipherVectorStore['addVectors']>[1][number];
};
let store: Awaited<ReturnType<typeof lookupCallStore>>;
let call: Awaited<ReturnType<typeof openLookupCall>>;
let index: SqlCipherVectorStore['addVectors'];
/** Index writes of the lookups, kept to repeat one after a deletion. */
const writes: Write[] = [];
beforeAll(async () => {
  index = SqlCipherVectorStore.prototype.addVectors;
  jest
    .spyOn(SqlCipherVectorStore.prototype, 'addVectors')
    .mockImplementation(async function (
      this: SqlCipherVectorStore,
      vectors,
      documents,
    ) {
      documents.forEach((document, at) =>
        writes.push({ vector: vectors[at]!, document }),
      );
      return index.call(this, vectors, documents);
    });
  store = await lookupCallStore();
  call = await openLookupCall();
}, 90_000);
afterAll(() => {
  call?.close();
  store?.close();
  jest.restoreAllMocks();
});

const rowWith = async (table: string, column: string, text: string) =>
  (
    await store.database.execute(
      `SELECT id, ${column} AS json FROM ${table} WHERE ${column} LIKE ?`,
      [`%${text}%`],
    )
  ).rows[0]!;
const live = () => true;
const { records, memory } = conversationToolIds;

test.each([
  {
    kind: 'health record',
    tool: records,
    text: recordMarkers.symptom_entry[0]!,
    remove: () => store.records.delete('symptom_entry', 'symptom-1'),
    lateWriteRefused: true,
  },
  {
    kind: 'appointment',
    tool: records,
    text: recordMarkers.appointment[0]!,
    remove: () => store.records.delete('appointment', 'visit-9'),
    lateWriteRefused: true,
  },
  {
    kind: 'past health history',
    tool: memory,
    text: savedMemoryWords.typedHistory,
    async remove() {
      const text = savedMemoryWords.typedHistory;
      const row = await rowWith('manual_history_entries', 'payload_json', text);
      const deletion = await openLocalCurrentHistoryDeletion();
      return deletion.deleteCurrent(String(row.id), live);
    },
    lateWriteRefused: true,
  },
  {
    // Its late index write is not refused yet; what a lookup returns is.
    kind: 'statement memory',
    tool: memory,
    text: savedMemoryWords.statement,
    async remove() {
      const text = savedMemoryWords.statement;
      const row = await rowWith('agent_memory_records', 'record_json', text);
      return deleteExactAgentMemory(
        store.database,
        String(row.id),
        String(row.json),
        live,
      );
    },
    lateWriteRefused: false,
  },
])(
  'a call no longer returns a deleted $kind',
  async ({ tool, text, remove, lateWriteRefused }) => {
    const has = async () =>
      (await call.ask(tool, { query: text })).items.some(({ content }) =>
        content.includes(text),
      );
    expect(await has()).toBe(true);
    const written = writes.filter(({ document }) =>
      document.pageContent.includes(text),
    );
    const late = written[written.length - 1]!;
    await remove();
    expect(await has()).toBe(false);
    if (!lateWriteRefused) return;
    // The lookup that wrote it is over, so the late write has its own store.
    const owner = new SqlCipherVectorStore(
      { modelIdentity: LOCAL_EMBEDDING_IDENTITY } as never,
      store.database,
    );
    await expect(
      index.call(owner, [late.vector], [late.document]),
    ).rejects.toThrow('Removed evidence cannot be indexed again.');
    expect(await has()).toBe(false);
  },
);
