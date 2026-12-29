import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { createAgentMemory } from '@orot/agent-memory';
import { createRecordRepository } from '@orot/storage';
import { removeLocalSourceWithMemory } from '../../../memory/removeSourceWithMemory';
import { createLocalE5RagService } from '../../../rag/localE5RagService';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import {
  captureCitations,
  seedCitedRecords,
  type Fixture,
} from '../testSupport/citedRecordsOfEveryKind';
import {
  markDeleted,
  type DeletionMarkTable,
} from '../testSupport/deletionMarks';
import {
  removedSourceId,
  withVisitListOverSource,
} from '../testSupport/visitListOverDeletedSource';
import { observe } from '../testSupport/observeCitedRecords';

jest.mock('../../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const openMemory = (f: Fixture) =>
  createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(f.database),
    embedder: { embed: async texts => texts.map(() => Float32Array.of(1, 0)) },
  });

/** The app's own deletion with a hook on its second step. */
async function appDeletion(
  f: Fixture,
  second: (original: () => Promise<boolean>) => Promise<boolean>,
) {
  const real = createRecordRepository(f.database);
  const repository = Object.create(real, {
    sourceRecords: {
      value: {
        ...real.sourceRecords,
        delete: (...args: Parameters<typeof real.sourceRecords.delete>) =>
          second(() => real.sourceRecords.delete(...args)),
      },
    },
  });
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  jest.mocked(createLocalE5RagService).mockReturnValue({
    prepare: async () => {},
    deleteChunks: async () => {},
  } as never);
  const memory = await openMemory(f);
  try {
    return await removeLocalSourceWithMemory(removedSourceId, memory);
  } finally {
    await memory.close();
  }
}

const states = [
  'present',
  'app deletion finished',
  'app deletion between its steps',
  'app deletion stopped, reopened',
  'hand mark source_deletion_tombstones',
  'hand mark agent_memory_removed_sources',
] as const;

test.each(
  (['document', 'recording'] as const).flatMap(source =>
    (['source', 'self'] as const).flatMap(by =>
      // Deleting a source does not touch a record that names no stored source.
      states
        .filter(state => by === 'source' || !state.startsWith('app '))
        .map(state => [source, by, state] as const),
    ),
  ),
)('%s, anchored by %s, %s', (source, by, state) =>
  withVisitListOverSource(source, async f => {
    // The app opens memory at startup, which creates the memory mark table.
    await (await openMemory(f)).close();
    const linked = await seedCitedRecords(f, source, by);
    const live = await captureCitations(f, linked);
    const look = async () => ({
      ...(await observe(f, linked, live)),
      rowsStored: (
        await f.database.execute('SELECT id FROM source_records WHERE id = ?', [
          removedSourceId,
        ])
      ).rows.length,
    });
    let seen: Awaited<ReturnType<typeof look>> | undefined;
    if (state === 'app deletion finished') await appDeletion(f, run => run());
    else if (state === 'app deletion between its steps')
      await appDeletion(f, async run => {
        seen = await look();
        return run();
      });
    else if (state === 'app deletion stopped, reopened') {
      await expect(
        appDeletion(f, async () => {
          throw new Error('Synthetic stop before the second step.');
        }),
      ).rejects.toThrow();
      f.reopen();
    } else if (state !== 'present') {
      const table = state.replace('hand mark ', '') as DeletionMarkTable;
      for (const { id, kind } of [
        { id: removedSourceId, kind: 'source_record' as const },
        { id: 'removed-span', kind: 'evidence_span' as const },
        ...linked,
      ])
        await markDeleted(f.database, table, id, kind);
    }
    seen ??= await look();
    const kept = state === 'present';
    const { table, periodPress, savedLoadForModel, rowsStored, ...rest } = seen;
    expect(rowsStored).toBe(state === 'app deletion finished' ? 0 : 1);
    expect(savedLoadForModel === 'ready').toBe(kept);
    expect(rest).toEqual({
      savedPress: kept ? 'shown' : 'missing',
      savedReuseValid: kept,
      atAGlance: kept,
      periodHasHeartRate: kept,
      periodHasSymptom: kept,
      periodHasDose: kept,
    });
    expect(new Set(Object.values(periodPress))).toEqual(
      new Set([kept ? 'shown' : 'available']),
    );
    for (const [kind, row] of Object.entries(table))
      expect({ kind, ...row, livePress: row.livePress === 'shown' }).toEqual({
        kind,
        livePress: kept,
        savedReportLink: kept ? 'shown' : 'missing',
        readRecord: kept,
        querySource: kept && by === 'source',
        inventory: kept,
        modelChunk: kept,
        searchCandidate: kept,
        modelGuardPasses: kept,
      });
  }),
);
