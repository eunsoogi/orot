import { createBoundedVisitQuestionChunkBuilder } from '../../../agent/visitQuestions/boundedEvidenceChunks';
import { createVisitQuestionEvidenceRevalidator } from '../../../agent/visitQuestions/evidenceRevalidation';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { withLocalDeletionAwareRevalidation } from '../../../memory/deletionAwareEvidenceRevalidation';
import { loadOverviewMetrics } from '../../../routes/overview/metricLoader';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openSavedRecordSource } from '../openSavedRecordSource';
import { registerSavedVisitPeriod } from '../savedVisitQuestionHealthContext';
import { registerSavedSpanCitation } from '../savedVisitQuestionCitation';
import {
  captureCitations,
  type CitedRecord,
  type Fixture,
} from './citedRecordsOfEveryKind';
import { removedSourceId } from './visitListOverDeletedSource';
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';

const signal = () => new AbortController().signal;

type Captured = Awaited<ReturnType<typeof captureCitations>>;

const shows = (result: { status: string }, id: string) =>
  result.status === 'available' && JSON.stringify(result).includes(`"${id}"`)
    ? 'shown'
    : result.status;

export async function observe(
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
