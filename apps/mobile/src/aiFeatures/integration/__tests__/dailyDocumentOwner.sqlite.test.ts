import { createRecordRepository } from '@orot/storage';
import { createDailyReportIdentity } from '@orot/domain';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import * as projection from '../dailyReportProjection';
import { createDailyReportFeature } from '../dailyReportFeature';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import * as selection from '../provider';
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

test.each([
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
      const supplement = 'Synthetic protected detail';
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
      const readSources = () =>
        Promise.all([
          records.get('health_observation', reportObservation.id),
          records.get('evidence_span', excerpt!.id),
        ]);
      const originalSources = await readSources();
      const controller = new AbortController();
      const option = createAppleSelectionOption('available');
      const { provider, modelId } = option;
      const projections = jest.spyOn(projection, 'dailyReportProviderFacts');
      const bridge = apple.appleFoundationModelsNativeBridge;
      const epoch = jest
        .spyOn(apple, 'dailyAppleProtection')
        .mockReturnValue('1');
      const cancel = jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
      let current = true;
      let index = -1;
      let heart = -1;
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
      const generate = jest
        .spyOn(bridge, 'generate')
        .mockImplementation(async request => {
          const serialized = serializeAppleRequest(request);
          if (serialized.nativeToolResults.length) {
            return {
              text: JSON.stringify({
                indexes: [heart, mode === 'invalid-source' ? 9999 : index],
              }),
              toolCalls: [],
              finishReason: 'complete',
            };
          }
          const user = request.messages.find(
            message => message.role === 'user',
          );
          if (user?.role !== 'user' || typeof user.content !== 'string')
            throw new Error('Missing report input.');
          const facts: { text: string; index: number }[] = JSON.parse(
            user.content,
          ).facts;
          index = facts.find(fact => fact.text.includes(prefix))?.index ?? -1;
          heart = facts.find(fact => fact.text.includes('72'))?.index ?? -1;
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'synthetic-call',
                name:
                  mode === 'write'
                    ? 'remember-daily-report'
                    : 'local-medical-documents',
                arguments: { index },
              },
            ],
          };
        });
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
      jest.spyOn(selection, 'resolveSelectedAiProvider').mockResolvedValue({
        status: 'ready',
        option,
        provider,
        modelId,
        selection: { providerId: provider.id, modelId },
        recipient: 'on-device',
        remoteProcessing: false,
        onDeviceSelectionWitness: {
          isCurrent: () => true,
          subscribe: () => () => {},
        },
      });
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
      const result = await started.result;
      const saved = await readAtomicReportPersistence(database, runId);
      const delivered = mode === 'read' || mode === 'invalid-source';
      // Count the original supplemental projection independently of callback delivery or saving.
      const reads = projections.mock.calls.filter(([, , facts]) =>
        facts.some(fact => fact.modelText === prefix + supplement),
      );
      expect(reads).toHaveLength(
        mode === 'cancel-before' || mode === 'write' ? 0 : 1,
      );
      expect(generate).toHaveBeenCalledTimes(
        mode === 'cancel-before' ? 0 : delivered ? 2 : 1,
      );
      if (mode !== 'cancel-before') {
        const offer = serializeAppleRequest(generate.mock.calls[0]![0]);
        expect(offer.toolNames).toEqual(['local-medical-documents']);
        expect(offer.prompt).not.toContain(supplement);
        expect(index).toBeGreaterThanOrEqual(0);
        if (!delivered) expect(cancel).toHaveBeenCalled();
      }
      if (delivered) {
        const payload = serializeAppleRequest(generate.mock.calls[1]![0]);
        expect(payload.nativeToolResults).toEqual([
          {
            toolCallId: 'synthetic-call',
            result: { items: [{ index, text: supplement }] },
          },
        ]);
        expect(payload.toolNames).toEqual([]);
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
