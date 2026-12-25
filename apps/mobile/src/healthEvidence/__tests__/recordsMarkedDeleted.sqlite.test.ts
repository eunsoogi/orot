import {
  createLocalRecordQueryRepository,
  createManualHistoryRepository,
  createRecordRepository,
  type RecordKind,
  type SqlDatabase,
} from '@orot/storage';
import {
  audioSource,
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  appointment,
  now,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  deletionMarkTables,
  markDeleted,
} from '../../aiFeatures/integration/testSupport/deletionMarks';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { readMedicalDocumentReportContext } from '../../generatedReports/medicalDocumentReportContext';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { loadOverviewMetrics } from '../../routes/overview/metricLoader';
import { installAgentMemorySchema } from '../../storage/agentMemorySchema';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { assertRetainedRecordsCurrent } from '../../storage/retainedRecordFreshness';
import { listTreatmentSourceChoices } from '../../treatmentContext/treatmentSourceChoices';
import { classifyDailyParentSources } from '../healthContext/dailyReportParentSources';
import { fillHealthQuantityDayTotals } from '../healthContext/quantityDayFill';
import { createHealthContextReader } from '../healthContext/reader';
import { createLocalEvidenceData } from '../localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../localEvidenceRepository';

const at = '2026-10-01T06:00:00.000Z';
const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
const signal = () => new AbortController().signal;

const withMarks = (run: (database: SqlDatabase) => Promise<void>) =>
  withMigratedDatabase(async ({ database }) => {
    // The app has its deletion marks before any read.
    await database.transaction(installAgentMemorySchema);
    await createConversationArtifactStorage(database).currentGeneration();
    await run(database);
  });

/** What each read finds of one ID that a document and a measurement share. */
async function found(database: SqlDatabase, id: string) {
  const evidence = createLocalHealthEvidenceRepository(database);
  const data = createLocalEvidenceData(database);
  const { candidates } = await data.readCandidates('심박수', signal());
  return {
    document: {
      read: (await evidence.readRecord('source_record', id)) !== null,
      source: (await evidence.querySource(id)).status === 'available',
      retained: await retained(database, 'source_record', id),
    },
    measurement: {
      read: (await evidence.readRecord('health_observation', id)) !== null,
      search: candidates.some(row => row.record.id === id),
      chunk:
        (await data.loadCurrentChunks([{ kind: 'health_observation', id }]))
          .length > 0,
      period: (await period(database)).includes('72'),
      atAGlance: Boolean(
        (await loadOverviewMetrics(database, new Date('2026-10-01T12:00:00Z')))
          .metrics.heartRate,
      ),
      retained: await retained(database, 'health_observation', id),
    },
  };
}

const period = async (database: SqlDatabase) =>
  JSON.stringify(
    await createHealthContextReader(database)(window, ['measurements']),
  );

async function retained(
  database: SqlDatabase,
  kind: 'source_record' | 'health_observation',
  id: string,
) {
  const row = await createRecordRepository(database).get(kind, id);
  return assertRetainedRecordsCurrent(
    database,
    [{ kind, id, revision: fingerprint(row) }],
    createManualHistoryRepository(database),
  ).then(
    () => true,
    () => false,
  );
}

const all = <T extends object>(reads: T, value: boolean) =>
  Object.fromEntries(Object.keys(reads).map(key => [key, value]));

describe.each(deletionMarkTables)('a mark in %s', table => {
  const mark = (database: SqlDatabase, id: string, kind?: RecordKind) =>
    markDeleted(database, table, id, kind);

  test.each([
    ['source_record', false, true],
    ['health_observation', true, false],
    [undefined, false, false],
  ] as const)(
    'for the kind %s leaves another kind with the same ID',
    (kind, documentKept, measurementKept) =>
      withMarks(async database => {
        const records = createRecordRepository(database);
        await records.put('source_record', audioSource('shared'));
        await records.put(
          'health_observation',
          healthObservation('shared', 'heart_rate', at),
        );
        const before = await found(database, 'shared');
        expect(before.document).toEqual(all(before.document, true));
        expect(before.measurement).toEqual(all(before.measurement, true));
        await mark(database, 'shared', kind);
        const after = await found(database, 'shared');
        expect(after.document).toEqual(all(after.document, documentKept));
        expect(after.measurement).toEqual(
          all(after.measurement, measurementKept),
        );
        // An ID without a kind is gone only when no record with it is kept.
        const kept = documentKept || measurementKept;
        expect(await records.listDeletedSourceReferenceIds(['shared'])).toEqual(
          kept ? [] : ['shared'],
        );
      }),
  );

  test('hides the record from the queries of the record tools', () =>
    withMarks(async database => {
      const records = createRecordRepository(database);
      const query = createLocalRecordQueryRepository(database);
      const segment = transcriptSegment('recording', '합성 녹취');
      await records.put('source_record', audioSource('recording'));
      await records.transcripts.append([segment]);
      const rows = [
        ['health_observation', healthObservation('pulse', 'heart_rate', at)],
        ['medication_definition', medicationDefinition('medication', at)],
        ['dose_event', importedDoseEvent('dose', at, 'taken')],
        ['appointment', appointment],
      ] as const;
      for (const [kind, row] of rows) await records.put(kind, row as never);
      const range = {
        fromInclusive: '2026-09-01T00:00:00.000Z',
        toExclusive: '2026-11-01T00:00:00.000Z',
      };
      const seen = async () => [
        (await query.queryHealthObservations({ type: 'heart_rate', ...range }))
          .records.length,
        (await query.queryImportedMedicationDefinitions(range)).records.length,
        (await query.queryImportedDoseEvents(range)).records.length,
        Number(
          (await query.queryNextConfirmedCalendarAppointment(now)).appointment
            ?.id === appointment.id,
        ),
        (
          await query.queryTranscriptEvidence({
            recordingSourceId: 'recording',
            ...range,
          })
        ).records.length,
      ];
      expect(await seen()).toEqual([1, 1, 1, 1, 1]);
      for (const [kind, row] of rows) await mark(database, row.id, kind);
      await mark(database, 'recording', 'source_record');
      expect(await seen()).toEqual([0, 0, 0, 0, 0]);
    }));

  test('discards the stored daily totals and the cached period of the record', () =>
    withMarks(async database => {
      const records = createRecordRepository(database);
      for (const [id, day] of [
        // The day of the first record is partial, so it gets no stored total.
        ['first', '2026-09-30'],
        ['marked', '2026-10-01'],
        ['kept', '2026-10-02'],
      ])
        await records.put('health_observation', {
          ...healthObservation(id!, 'heart_rate', `${day}T06:00:00.000Z`),
          ingestedAt: '2026-10-05T00:00:00.000Z',
        });
      await fillHealthQuantityDayTotals(database, {
        timeZone: 'UTC',
        now: '2026-10-05T00:00:00.000Z',
        yieldBetweenBatches: async () => {},
      });
      const days = async () =>
        (
          await database.execute(
            'SELECT DISTINCT date FROM health_quantity_day_totals ORDER BY date',
          )
        ).rows.map(row => row.date);
      expect(await days()).toEqual(['2026-10-01', '2026-10-02']);
      const read = createHealthContextReader(database);
      const samples = async () =>
        (await read(window, ['measurements'])).quantities
          .flatMap(series => series.days)
          .map(day => day.date);
      expect(await samples()).toEqual(['2026-10-01', '2026-10-02']);
      await mark(database, 'marked', 'dose_event');
      expect(await days()).toEqual(['2026-10-01', '2026-10-02']);
      expect(await samples()).toEqual(['2026-10-01', '2026-10-02']);
      await mark(database, 'marked', 'health_observation');
      expect(await days()).toEqual(['2026-10-02']);
      expect(await samples()).toEqual(['2026-10-02']);
    }));

  test('takes a diagnosis off the treatment choices', () =>
    withMarks(async database => {
      await createRecordRepository(database).put('health_observation', {
        ...healthObservation('diagnosis', '합성 진단', at),
        observationKind: 'diagnosis',
        provenance: { origin: 'clinician_recorded', sourceRecordIds: [] },
      });
      const [choice] = await listTreatmentSourceChoices(database, signal());
      expect(choice?.label).toBe('합성 진단');
      await mark(database, 'diagnosis', 'health_observation');
      expect(await listTreatmentSourceChoices(database, signal())).toEqual([]);
      // A choice that was read before the mark cannot be used either.
      expect(await choice!.request.revalidateEvidence([], signal())).toBe(
        false,
      );
    }));

  test('takes a document out of the documents of a report', () =>
    withMarks(async database => {
      const document = syntheticCheckupDocument();
      await saveSyntheticDocument(database, document, at);
      const read = async () =>
        JSON.stringify(
          await readMedicalDocumentReportContext(database, { sources: [] }),
        ).includes(document.displayName);
      const parent = async () =>
        (await classifyDailyParentSources(database, [document.id]))[0]![1];
      expect([await read(), await parent()]).toEqual([true, 'restricted']);
      await mark(database, document.id, 'source_record');
      expect([await read(), await parent()]).toEqual([false, 'removed']);
    }));
});
