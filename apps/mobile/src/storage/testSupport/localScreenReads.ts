import type { SqlExecutor } from '@orot/storage';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { readSecureOverviewProjection } from '../readSecureOverviewProjection';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import {
  requestRecentSavedMaterialPage,
  type RecentPageState,
} from '../../routes/requestRecentSavedMaterialPage';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import {
  syntheticObservation,
  syntheticSourceRecord,
  type openConversationToolLoadStore,
} from './conversationToolLoadFixture';

type Store = Awaited<ReturnType<typeof openConversationToolLoadStore>>;

export const syntheticMemoryId = 'synthetic-memory';

/** Adds one confirmed synthetic memory for the saved-memory list. */
export async function seedSyntheticMemory(store: Store) {
  await new SqlCipherAgentMemoryStorage(store.database).append({
    id: syntheticMemoryId,
    text: 'Synthetic memory',
    vector: new Float32Array([1]),
    tags: [],
    entities: [],
    importance: 0.5,
    createdAt: 1000,
    reinforcements: 0,
    meta: {
      memoryKey: syntheticMemoryId,
      kind: 'preference',
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
    },
  });
}

/** At a Glance: the production isolated read used by each Overview reader,
 * on its own read-only connection to the same synthetic file. */
export async function readAtAGlance(store: Store) {
  let published: string | undefined;
  const outcome = await readSecureOverviewProjection<string>({
    owner: store.database,
    ownerIsCurrent: () => true,
    open: () =>
      readonlyOpen(store.f.filename, () => {}) as unknown as ReturnType<
        Parameters<typeof readSecureOverviewProjection>[0]['open']
      >,
    project: async (tx: SqlExecutor) =>
      (await tx.execute('SELECT id FROM health_observations')).rows
        .map(row => String(row.id))
        .join(','),
    signal: new AbortController().signal,
    publish: (value: string) => {
      published = value;
    },
    protectedChart: false,
  });
  return outcome === 'published' && published !== undefined
    ? published
    : outcome;
}

/** Records media stream: the production first-page reader. */
export async function readRecordsMedia(store: Store) {
  const rows = await readCommittedRecentSourcePage(
    store.database,
    undefined,
    new AbortController().signal,
  );
  return rows.map(row => row.id).join(',');
}

/** Records saved-material stream: the production page request with the
 * production protected material reader, reporting its terminal page state. */
export async function readRecordsSavedMaterial(store: Store) {
  let state: RecentPageState = 'idle';
  const owner = () => true;
  await requestRecentSavedMaterialPage<{ key: string; createdAt: string }>({
    captureCurrent: () => owner,
    canAccess: owner,
    settledOwner: owner,
    metadataOnly: true,
    load: (before, options) =>
      readProtectedRecentMaterialPage(
        { database: store.database, isCurrent: owner },
        before as never,
        options!,
      ) as never,
    refuse: () => {
      state = 'refused';
    },
    forgetWitnesses: () => {},
    pending: { current: null },
    generation: { current: 0 },
    witnesses: { current: new Map() },
    published: { current: [] },
    setRows: () => {},
    setMore: () => {},
    setState: next => {
      if (state !== 'refused')
        state = typeof next === 'function' ? next(state) : next;
    },
  });
  return state;
}

/** Saved memories list: the production list read on the shared connection. */
export async function readSavedMemories(store: Store) {
  const rows = await readSavedLocalMemoryDatabase(store.database, () => true);
  return rows.map(row => row.id).join(',');
}

export const localScreenReads = [
  {
    name: 'atAGlance',
    read: readAtAGlance,
    expected: syntheticObservation.id,
  },
  {
    name: 'recordsMedia',
    read: readRecordsMedia,
    expected: syntheticSourceRecord.id,
  },
  {
    name: 'recordsSavedMaterial',
    read: readRecordsSavedMaterial,
    expected: 'ready',
  },
  {
    name: 'savedMemories',
    read: readSavedMemories,
    expected: syntheticMemoryId,
  },
] as const;
