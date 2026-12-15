import type { AgentMemoryService } from '@orot/agent-memory';
import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { createRecordingLibraryService } from '../../recording/recordingLibraryService';
import { RecordingDeletionTimingProbe } from '../../recording/recordingDeletionTimingProbe';
import { removeLocalSourceWithMemory } from '../removeSourceWithMemory';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));

const sourceId = '123e4567-e89b-12d3-a456-426614174001';

function setup(now: { value: number }) {
  const database = {} as SqlDatabase;
  const repository = {
    listSourceDeletionReferences: jest.fn(async () => {
      now.value += 5;
      return [];
    }),
    sourceRecords: {
      delete: jest.fn(
        async (
          _id: string,
          deleteDerived: (transaction: unknown) => Promise<void>,
        ) => {
          await deleteDerived({});
          now.value += 11;
          return true;
        },
      ),
    },
  } as unknown as RecordRepository;
  const rag = {
    prepare: jest.fn(async () => {
      now.value += 3;
    }),
    deleteChunks: jest.fn(async () => {
      now.value += 2;
    }),
  };

  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  jest.mocked(createLocalE5RagService).mockReturnValue(rag as never);

  const memory = {
    removeSource: jest.fn(
      async (_id: string, deleteSource: () => Promise<boolean>) => {
        now.value += 7;
        return {
          sourceDeleted: await deleteSource(),
          memoriesDeleted: 1,
        };
      },
    ),
  } as unknown as AgentMemoryService;
  return { database, memory, rag, repository };
}

test('separates derived cleanup from the source database commit', async () => {
  const now = { value: 0 };
  const { memory, rag, repository } = setup(now);
  const probe = new RecordingDeletionTimingProbe(() => now.value);
  probe.mark('confirmation-tap');

  const result = await removeLocalSourceWithMemory(sourceId, memory, probe);
  probe.finish('success');
  probe.mark('list-refresh');

  expect(result).toEqual({ sourceDeleted: true, memoriesDeleted: 1 });
  expect(rag.prepare).toHaveBeenCalledTimes(1);
  expect(repository.listSourceDeletionReferences).toHaveBeenCalledWith(
    sourceId,
  );
  expect(repository.sourceRecords.delete).toHaveBeenCalledTimes(1);
  expect(probe.snapshot().durationsMs).toMatchObject({
    derivedDataCleanup: 15,
    databaseDeleteCommit: 13,
  });
  expect(
    probe.snapshot().events.map(event => [event.stage, event.phase]),
  ).toEqual([
    ['confirmation-tap', 'mark'],
    ['derived-data-cleanup', 'begin'],
    ['protected-database-open', 'begin'],
    ['protected-database-open', 'end'],
    ['deletion-rag-prepare', 'begin'],
    ['deletion-rag-prepare', 'end'],
    ['source-reference-snapshot', 'begin'],
    ['source-reference-snapshot', 'end'],
    ['derived-data-cleanup', 'end'],
    ['database-delete-commit', 'begin'],
    ['database-delete-commit', 'end'],
    ['list-refresh', 'mark'],
  ]);
  expect(JSON.stringify(probe.snapshot())).not.toContain(sourceId);
});

test('settles an already absent recording without attributing the competing database delete', async () => {
  const now = { value: 0 };
  const { memory, repository } = setup(now);
  jest.mocked(repository.sourceRecords.delete).mockResolvedValueOnce(false);
  // The initial lookup sees the recording, but another writer wins before source deletion.
  repository.get = jest
    .fn()
    .mockResolvedValueOnce({ sourceKind: 'audio_recording' })
    .mockResolvedValueOnce(null);
  const cleanup = jest.fn(async () => {});
  const restore = jest.fn(async () => {});
  const library = createRecordingLibraryService({
    loadRepository: async () => repository,
    openMemory: async () => memory,
    removeSource: removeLocalSourceWithMemory,
    assertRecordingStopped: async () => {},
    audioDeletion: {
      reconcile: async () => {},
      stage: async () => {},
      commit: cleanup,
      restore,
    },
  });
  const probe = new RecordingDeletionTimingProbe(() => now.value);
  probe.mark('confirmation-tap');
  const committedReceipt = jest.fn(() => probe.mark('list-refresh'));

  await expect(
    library.deleteRecordingWithCommit!(sourceId, committedReceipt, probe),
  ).resolves.toEqual({ audioCleanupPending: false });

  expect(repository.get).toHaveBeenCalledTimes(2);
  expect(committedReceipt).toHaveBeenCalledTimes(1);
  expect(cleanup).toHaveBeenCalledWith(sourceId);
  expect(restore).not.toHaveBeenCalled();
  expect(probe.snapshot()).toMatchObject({
    succeeded: true,
    durationsMs: {
      confirmationToDatabaseCommit: null,
      databaseCommitToListRefresh: null,
    },
  });
  expect(probe.snapshot().events).toContainEqual(
    expect.objectContaining({
      stage: 'database-delete-commit',
      phase: 'end',
      outcome: 'unchanged',
    }),
  );
});

test('notifies mounted derived views after a source deletion commits', async () => {
  const { memory } = setup({ value: 0 });
  const notified = jest.fn();
  const scoped: unknown[] = [];
  const unsubscribe = subscribeLocalSourceDeletion((...event) => {
    notified(...event);
    scoped.push(sourceDeletionDetailsInDispatch()?.sourceRecordIds);
  });
  try {
    await removeLocalSourceWithMemory(sourceId, memory);
    // Existing owners still get an unscoped notice; the details name the
    // removed records for owners that match saved record IDs.
    expect(notified).toHaveBeenCalledTimes(1);
    expect(notified).toHaveBeenCalledWith('local', undefined);
    expect(scoped).toEqual([expect.any(Set)]);
    expect(scoped[0]).toContain(sourceId);
    // A delete that commits nothing sends no source-deletion event.
    const { memory: failing, repository } = setup({ value: 0 });
    jest.mocked(repository.sourceRecords.delete).mockResolvedValueOnce(false);
    await removeLocalSourceWithMemory(sourceId, failing);
    expect(notified).toHaveBeenCalledTimes(1);
    expect(scoped).toHaveLength(1);
  } finally {
    unsubscribe();
  }
});

test('closes a failed derived cleanup span without invoking the source commit', async () => {
  const now = { value: 0 };
  const { memory, rag, repository } = setup(now);
  const failure = new Error('RAG preparation failed');
  jest.mocked(rag.prepare).mockRejectedValueOnce(failure);
  const probe = new RecordingDeletionTimingProbe(() => now.value);
  probe.mark('confirmation-tap');

  await expect(
    removeLocalSourceWithMemory(sourceId, memory, probe),
  ).rejects.toBe(failure);

  expect(repository.sourceRecords.delete).not.toHaveBeenCalled();
  expect(memory.removeSource).not.toHaveBeenCalled();
  expect(probe.snapshot().events).toEqual([
    { stage: 'confirmation-tap', phase: 'mark', elapsedMs: 0 },
    { stage: 'derived-data-cleanup', phase: 'begin', elapsedMs: 0 },
    { stage: 'protected-database-open', phase: 'begin', elapsedMs: 0 },
    {
      stage: 'protected-database-open',
      phase: 'end',
      elapsedMs: 0,
      outcome: 'success',
    },
    { stage: 'deletion-rag-prepare', phase: 'begin', elapsedMs: 0 },
    {
      stage: 'deletion-rag-prepare',
      phase: 'end',
      elapsedMs: 0,
      outcome: 'failure',
    },
    {
      stage: 'derived-data-cleanup',
      phase: 'end',
      elapsedMs: 0,
      outcome: 'failure',
    },
  ]);
});
