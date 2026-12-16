import { dailyProtectedTrace } from '../testSupport/dailyProtectedTrace';
import {
  dailyReadAppleProvider,
  selectDailyAppleProvider,
} from '../testSupport/dailyReadAppleProvider';
import { createRecordRepository } from '@orot/storage';
import { AppointmentSchema, createDailyReportIdentity } from '@orot/domain';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import * as projection from '../dailyReportProjection';
import { createDailyReportFeature } from '../dailyReportFeature';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

jest.mock('../openDailyReportDatabase');

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const refused = [
  'local-reviewed-memory',
  'local-generated-artifacts',
  'local-conversation-artifacts',
  'local-research-artifacts',
  'artifact-personal-source',
  'artifact-reviewed-memory-source',
  'local-health-context',
] as const;
test.each([
  ...refused,
  'read',
  'locked',
  'unavailable',
  'db-retired',
  'cancel-before',
  'cancel-after',
  'write',
  'invalid-source',
] as const)(
  'Daily owns the selected Apple callback through delivery and save (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { database } = connection;
      await prepareReportDatabase(database);
      const prefix = 'A'.repeat(500);
      const supplement =
        'Lab note 2035-01-01T00:00:00+00:00: sodium 139 mmol/L.';
      const document = syntheticCheckupDocument(
        undefined,
        'Synthetic checkup',
        prefix + supplement,
      );
      const at = '2035-01-01T06:00:00.000Z';
      await saveSyntheticDocument(
        database,
        document,
        '2035-01-01T00:00:00+00:00',
        at,
      );
      const [excerpt] = makeMedicalDocumentEvidenceSpans(document, at);
      const records = createRecordRepository(database);
      const denied = refused.some(name => name === mode);
      const appointment = AppointmentSchema.parse({
        id: 'synthetic-appointment',
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        status: 'scheduled',
      });
      await records.put('appointment', appointment);
      const readSources = () =>
        Promise.all([
          records.get('appointment', appointment.id),
          records.get('health_observation', reportObservation.id),
          records.get('evidence_span', excerpt!.id),
        ]);
      const originalSources = await readSources();
      const controller = new AbortController();
      const projections = jest.spyOn(projection, 'dailyReportProviderFacts');
      const bridge = apple.appleFoundationModelsNativeBridge;
      const epoch = jest
        .spyOn(apple, 'dailyAppleProtection')
        .mockReturnValue('1');
      const cancel = jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
      let current = true;
      let availability = 0;
      jest.spyOn(bridge, 'getAvailability').mockImplementation(async () => {
        availability++;
        if (availability === 1 && mode === 'cancel-before') controller.abort();
        if (availability === 2) {
          if (mode === 'unavailable') return { status: 'modelNotReady' };
          if (mode === 'locked') epoch.mockReturnValue('3');
          if (mode === 'db-retired') current = false;
          if (mode === 'cancel-after') controller.abort();
        }
        return { status: 'available' };
      });
      const model = dailyReadAppleProvider(mode, denied, prefix);
      const { generate } = model;
      const runId = 'synthetic-daily-apple';
      jest.useFakeTimers({
        now: Date.parse('2035-01-01T12:00:00Z'),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
      });
      const options = Intl.DateTimeFormat().resolvedOptions();
      jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ ...options, timeZone: 'UTC' });
      jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
        capture?.(() => current);
        return database;
      });
      selectDailyAppleProvider();
      const feature = createDailyReportFeature(
        { authorize: async () => 'renewal_required' },
        { createOperationRunId: () => runId, selectedAi: {} },
      );
      const started = feature.start(
        createDailyReportIdentity('2035-01-01', 'UTC'),
        reportRequest().mode,
      );
      if (started.status !== 'started') throw new Error(started.status);
      controller.signal.addEventListener('abort', started.cancel);
      const result = await dailyProtectedTrace(mode, started.result);
      const { index, heart, plan } = model.indexes;
      const saved = await readAtomicReportPersistence(database, runId);
      const delivered = mode === 'read' || mode === 'invalid-source';
      // Count the original supplemental projection independently of callback delivery or saving.
      const reads = projections.mock.calls.filter(([, , facts]) =>
        facts.some(fact => fact.modelText === prefix + supplement),
      );
      expect(reads).toHaveLength(
        denied || mode === 'cancel-before' || mode === 'write' ? 0 : 1,
      );
      expect(generate).toHaveBeenCalledTimes(
        mode === 'cancel-before' ? 0 : mode === 'read' ? 5 : delivered ? 3 : 1,
      );
      if (mode !== 'cancel-before') {
        const offer = serializeAppleRequest(generate.mock.calls[0]![0]);
        expect(offer.toolNames).toEqual([
          'local-health-context',
          'local-personal-records',
          'local-medical-documents',
        ]);
        expect(offer.prompt).not.toContain(supplement);
        expect(index).toBeGreaterThanOrEqual(0);
        if (!delivered) expect(cancel).toHaveBeenCalled();
      }
      if (delivered) {
        const payload = serializeAppleRequest(generate.mock.calls[1]![0]);
        expect(payload.nativeToolResults).toEqual([
          {
            toolCallId: 'synthetic-call',
            result: { index, quoteSelectionPending: true },
          },
        ]);
        expect(payload.toolNames).toEqual([]);
        expect(payload.prompt).toContain(supplement);
        expect(
          serializeAppleRequest(generate.mock.calls[2]![0]).prompt,
        ).toContain(supplement);
        expect(payload.modelRoute).toBeUndefined();
      }
      expect(await readSources()).toEqual(originalSources);
      const reopened = await createDailyReportStorage(database).lookup(
        createDailyReportIdentity('2035-01-01', 'UTC'),
      );
      if (mode !== 'read') {
        expect(reopened.status).toBe('missing');
        expect(result.status).toBe('failed');
        expect(saved).toEqual({ heads: [], row: [] });
        return;
      }
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') throw new Error('Expected report.');
      const refs = result.report.observations.flatMap(o => o.sourceReferences);
      const completed = serializeAppleRequest(generate.mock.calls[4]![0]);
      expect(completed.toolNames).toEqual([]);
      expect(completed.nativeToolResults).toEqual([
        {
          toolCallId: 'lookup-1',
          result: {
            items: [
              {
                index: heart,
                kind: 'health_observation',
                sourceCount: 1,
                matchesInitialFact: true,
              },
            ],
          },
        },
        {
          toolCallId: 'lookup-2',
          result: {
            items: [
              {
                index: plan,
                kind: 'appointment',
                sourceCount: 1,
                matchesInitialFact: true,
              },
            ],
          },
        },
      ]);
      expect(JSON.stringify(completed.nativeToolResults)).not.toContain(
        appointment.id,
      );
      expect(refs).toContainEqual({
        source: 'appointment',
        recordId: appointment.id,
      });
      expect(refs).toContainEqual({
        source: 'evidence_span',
        recordId: excerpt!.id,
      });
      expect(refs).toContainEqual({
        source: 'health_observation',
        recordId: reportObservation.id,
      });
      expect(reopened).toMatchObject({
        status: 'saved',
        report: result.report,
      });
      expect(saved.heads).toHaveLength(1);
      expect(JSON.stringify(result.report)).not.toContain(supplement);
    } finally {
      connection.close();
    }
  },
);
