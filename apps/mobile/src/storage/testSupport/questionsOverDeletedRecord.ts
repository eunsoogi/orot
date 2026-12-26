import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { markDeleted } from '../../aiFeatures/integration/testSupport/deletionMarks';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { removeLocalSourceWithMemory } from '../../memory/removeSourceWithMemory';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../secureDatabase';
import {
  citedResults,
  offeredBy,
  resultIds,
  type CitedResult,
} from './resultsForVisitQuestions';
import { sharedWord } from './savedResultsInSearch';
import { openMemory, saveQuestion, type Opened } from './savedVisitQuestion';

const { signal } = new AbortController();
/** The app's own deletion of a document or recording. The calling test mocks
 * the opened database. With `stop` the second of its two steps fails. */
export async function deleteSource(
  { database, repository }: Pick<Opened, 'database' | 'repository'>,
  id: string,
  stop: boolean,
) {
  const sourceRecords = {
    ...repository.sourceRecords,
    ...(stop && { delete: () => Promise.reject(new Error('Synthetic stop.')) }),
  };
  jest
    .mocked(openLocalStorage)
    .mockResolvedValue(
      Object.create(repository, { sourceRecords: { value: sourceRecords } }),
    );
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  const nothing = async () => {};
  jest
    .mocked(createLocalE5RagService)
    .mockReturnValue({ prepare: nothing, deleteChunks: nothing } as never);
  const memory = await openMemory(database);
  try {
    const removed = removeLocalSourceWithMemory(id, memory);
    if (stop) await removed.catch(() => undefined);
    else await removed;
  } finally {
    await memory.close();
  }
  const stored = await repository.sourceRecords.get(id);
  expect(Boolean(stored)).toBe(stop);
}

/** What can happen to the health record `inside`. */
export const recordChanges = {
  nothing: async () => {},
  'marked by the first step': ({ database }: Opened) =>
    markDeleted(
      ...([database, 'agent_memory_removed_sources', 'inside'] as const),
      'health_observation',
    ),
  'marked by the second step': ({ database }: Opened) =>
    markDeleted(
      ...([database, 'source_deletion_tombstones', 'inside'] as const),
      'health_observation',
    ),
  deleted: ({ repository }: Opened) =>
    repository.delete('health_observation', 'inside'),
  'another kind marked': ({ database }: Opened) =>
    markDeleted(
      ...([database, 'agent_memory_removed_sources', 'inside'] as const),
      'symptom_entry',
    ),
};

/** The app's own tools and save, for questions that cite one saved result. */
export async function questionsOver(opened: Opened, name: CitedResult) {
  const { data } = opened;
  Object.assign(data, {
    rag: { index: async () => {}, search: async () => [] },
    findIdentifiers: async () => [],
    loadStaleArtifacts: async () => [],
  });
  const services = createAiFeatureServices(consent, {
    loadLocalData: async () => data,
  });
  const tools = await services.generatedArtifactTools!();
  const kind = citedResults[name].at(-1)!;
  /** The result as a model gets it now, if any. */
  async function offer() {
    const tool = tools.tools.find(({ id }) => id === offeredBy[kind])!;
    const found = await tool.search({
      ...{ operationRunId: 'visit', operationKey: 'search', signal },
      ...{ input: { query: sharedWord }, resultLimit: 8 },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      maxPayloadBytes: 200_000,
    });
    if ('status' in found) throw new Error('Unexpected consent result.');
    return found.items.find(
      item => services.resolveSource!(item)?.sourceId === resultIds[kind],
    );
  }
  type Offered = NonNullable<Awaited<ReturnType<typeof offer>>>;
  const save = (
    ...[id, source, beforeWrite]: [string, Offered, (() => Promise<unknown>)?]
  ) =>
    saveQuestion(opened, {
      ...{ id, source, beforeWrite, resolveSource: services.resolveSource },
      validate: (reference, until) => tools.validate([reference], until),
    });
  return { offer, save };
}
