import { sourcesOpen } from '../../../aiFeatures/integration/testSupport/sourcesOpen';
import {
  AGENT_MEMORY_NAMESPACE,
  createAgentMemoryStoreView,
  createAgentMemoryTools,
  type AgentMemoryService,
} from '@orot/agent-memory';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../../aiFeatures/integration/evidenceUtils';
import { buildMemoryEvidence } from '../../../aiFeatures/integration/memoryEvidence';
import {
  providerVisibleAgentMemory,
  providerVisiblePersistedMemory,
} from '../../../memory/providerVisibleMemory';
import { readSavedLocalMemoryDatabase } from '../../../memory/savedLocalMemories';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { assertRetainedRecordsCurrent } from '../../../storage/retainedRecordFreshness';
import { searchReviewedMemoryFromStore } from '../reviewedMemorySearch';
import { appointment } from './persistenceFixtures';

/** Synthetic question texts; `v0` is the first and `v4` that of a new question. */
export const wording = (n: number) =>
  `합성 질문 ${'가나다라마'[n]}판을 어떻게 확인할까요?`;
/** Which of those texts a memory holds. */
export const texts = (text: string) =>
  [0, 1, 2, 3, 4]
    .flatMap(n => (text.includes(wording(n)) ? [`v${n}`] : []))
    .join();

const memoryKey = `visit-question-review:${appointment.id}`;

/** Everything through which a model gets the text of a saved memory. */
export async function readsOf(
  database: SqlDatabase,
  service: AgentMemoryService,
) {
  const visible = providerVisibleAgentMemory(service);
  const store = createAgentMemoryStoreView(visible, {} as never);
  const { hits } = await searchReviewedMemoryFromStore(store, '질문', 5);
  const recall = createAgentMemoryTools(visible, {} as never).find(
    tool => tool.name === 'recall_user_memory',
  ) as unknown as { func(...args: unknown[]): Promise<string> };
  const recalled = JSON.parse(
    await recall.func({ query: '질문', limit: 5 }, undefined, { store }),
  ) as { text: string }[];
  const byKey = await visible.getByKey(memoryKey);
  const inStore = await store.get([...AGENT_MEMORY_NAMESPACE], memoryKey);
  const { rows } = await database.execute(
    'SELECT id FROM agent_memory_records ORDER BY rowid',
  );
  const byId = await Promise.all(
    rows.map(async ({ id }) => (await visible.getById(String(id)))?.text),
  );
  const { items } = await captureEvidence(database);
  const some = (list: readonly (string | undefined)[]) =>
    list.flatMap(text => (text ? [texts(text)] : []));
  return {
    search: some(hits.map(hit => hit.text)),
    tool: some(recalled.map(hit => hit.text)),
    key: some([byKey?.text]),
    storeKey: some([inStore?.value.text as string | undefined]),
    id: some(byId),
    evidence: some(items.map(item => item.content)),
  };
}
/** The expected `readsOf` when AI reads exactly these memories. */
export const everyRead = (...held: string[]) => ({
  ...{ search: held, tool: held, key: held, storeKey: held },
  ...{ id: held, evidence: held },
});

/** The memories as evidence that a model run keeps for later use. */
export async function captureEvidence(database: SqlDatabase) {
  const storage = new SqlCipherAgentMemoryStorage(database);
  const registry = new LocalEvidenceReferenceRegistry();
  const records = (await storage.listRecords()).filter(
    providerVisiblePersistedMemory,
  );
  const { items } = await buildMemoryEvidence({ records, storage, registry });
  return { registry, items, records };
}

/** Whether evidence that was captured before may still support a new result. */
export async function reusable(
  database: SqlDatabase,
  { registry, items, records }: Awaited<ReturnType<typeof captureEvidence>>,
) {
  const signal = new AbortController().signal;
  if (await sourcesOpen(registry, items, signal)) return true;
  return database
    .transaction(tx =>
      assertRetainedRecordsCurrent(
        tx,
        records.map(({ id, text, meta }) => ({
          kind: 'reviewed_memory' as const,
          id,
          revision: fingerprint({ text, meta }),
        })),
        createManualHistoryRepository(database),
      ),
    )
    .then(
      () => true,
      () => false,
    );
}

export async function listedMemories(database: SqlDatabase) {
  const rows = await readSavedLocalMemoryDatabase(database, () => true);
  return rows.map(row => ({
    text: texts(row.text),
    usable: !row.unavailableReason,
    snapshot: row.historicalSnapshot === true,
  }));
}
/** The expected lists: memories that AI reads, and past records of the person. */
export const usable = (text: string) => ({
  ...{ text, usable: true, snapshot: false },
});
export const pastRecord = (text: string) => ({
  ...{ text, usable: false, snapshot: true },
});
