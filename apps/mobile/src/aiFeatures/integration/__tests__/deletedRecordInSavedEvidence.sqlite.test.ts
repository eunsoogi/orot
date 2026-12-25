import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { createAgentMemory } from '@orot/agent-memory';
import { createRecordRepository } from '@orot/storage';
import { createBoundedVisitQuestionChunkBuilder } from '../../../agent/visitQuestions/boundedEvidenceChunks';
import { createVisitQuestionEvidenceRevalidator } from '../../../agent/visitQuestions/evidenceRevalidation';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { withLocalDeletionAwareRevalidation } from '../../../memory/deletionAwareEvidenceRevalidation';
import { removeLocalSourceWithMemory } from '../../../memory/removeSourceWithMemory';
import { createLocalE5RagService } from '../../../rag/localE5RagService';
import { loadOverviewMetrics } from '../../../routes/overview/metricLoader';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openSavedRecordSource } from '../openSavedRecordSource';
import { registerSavedVisitPeriod } from '../savedVisitQuestionHealthContext';
import { registerSavedSpanCitation } from '../savedVisitQuestionCitation';
import {
  captureCitations,
  seedCitedRecords,
  type CitedRecord,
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
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';

jest.mock('../../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const signal = () => new AbortController().signal;

type Captured = Awaited<ReturnType<typeof captureCitations>>;

const shows = (result: { status: string }, id: string) =>
  result.status === 'available' && JSON.stringify(result).includes(`"${id}"`)
    ? 'shown'
    : result.status;

async function observe(
  f: Fixture,
  linked: readonly CitedRecord[],
  live: Captured,
) {
  const { database, records, evidence } = f;
  const data = createLocalEvidenceData(database);
  const local = { ...data, repository: evidence } as never;
  const registry = new LocalEvidenceReferenceRegistry();
  const revalidate = createVisitQuestionEvidenceRevalidator({
    appointment,
    query: '합성',
    metadataByCitation: live.collection.metadataByCitation,
    queryService: {
      queryNextConfirmedCalendarAppointment: async () => ({
        status: 'available',
        appointment,
      }),
      searchMemory: jest.fn(),
    } as never,
    repository: records as never,
    buildChunks: createBoundedVisitQuestionChunkBuilder(async () => data),
    currentTime: () => now,
  });
  const service = createVisitQuestionSourceService(registry, async () => local);
  const guard = withLocalDeletionAwareRevalidation(async () => true, {
    openRecords: async () => records,
    openMemoryDatabase: async () => database,
  });
  const inventory = (await evidence.readInventory()).records;
  const candidates = (await data.readCandidates('합성표식', signal()))
    .candidates;
  const queried = await evidence.querySource(removedSourceId);
  const period = JSON.stringify(
    await data.readHealthContext!(
      {
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-05T00:00:00Z',
        timeZone: 'UTC',
      },
      ['measurements', 'medications', 'symptoms'],
      signal(),
    ),
  );
  const has = (
    rows: readonly { kind: string; record: { id: string } }[],
    x: CitedRecord,
  ) => rows.some(row => row.kind === x.kind && row.record.id === x.id);
  const table: Record<string, Record<string, unknown>> = {};
  for (const x of linked) {
    const item = live.collection.batch.items.find(i => i.evidenceId === x.id);
    const chunks = await data.loadCurrentChunks([x], signal());
    table[x.kind] = {
      livePress: item
        ? shows(
            await registry.readSource(
              service.registerVisitQuestionSource(item, async () =>
                revalidate([item]),
              ),
              signal(),
            ),
            x.id,
          )
        : 'not captured',
      savedReportLink: shows(
        await openSavedRecordSource(
          { reference: { evidenceId: x.id }, records: [x] } as never,
          local,
          signal(),
        ),
        x.id,
      ),
      readRecord: (await evidence.readRecord(x.kind, x.id)) !== null,
      querySource: has(queried.records, x),
      inventory: has(inventory, x),
      modelChunk: chunks.length > 0,
      searchCandidate: has(candidates as never, x),
      modelGuardPasses: item ? await guard([item], signal()) : 'n/a',
    };
  }
  const link = registerSavedSpanCitation({
    spanId: 'removed-span',
    registry,
    records,
    sourceReader: evidence,
  });
  const periodPress: Record<string, unknown> = {};
  for (const [topic, text] of [
    ['measurements', '72'],
    ['symptoms', '합성표식 증상'],
    ['medications', 'Synthetic medication'],
  ] as const) {
    const saved = registerSavedVisitPeriod(
      {
        revision: 'a'.repeat(64),
        deletionGeneration: 0,
        scope: {
          kind: 'health_context_period',
          version: 1,
          topic,
          window: {
            fromInclusive: '2026-10-01T00:00:00Z',
            toExclusive: '2026-10-05T00:00:00Z',
            timeZone: 'UTC',
          },
        },
      },
      data.readHealthContext,
      registry,
    );
    const opened = await registry.readSource(saved, signal(), 'saved-source');
    periodPress[topic] =
      opened.status === 'available' && JSON.stringify(opened).includes(text)
        ? 'shown'
        : opened.status;
  }
  return {
    periodPress,
    savedPress: shows(
      await registry.readSource(link, signal(), 'saved-source'),
      'removed-span',
    ),
    savedReuseValid: await registry.revalidateEvidence([link], signal()),
    savedLoadForModel: (await f.load(true)).status,
    atAGlance: Boolean(
      (await loadOverviewMetrics(database, new Date('2026-10-01T12:00:00Z')))
        .metrics.heartRate,
    ),
    periodHasHeartRate: period.includes('72'),
    periodHasSymptom: period.includes('합성표식 증상'),
    periodHasDose: period.includes('Synthetic medication'),
    table,
  };
}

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
