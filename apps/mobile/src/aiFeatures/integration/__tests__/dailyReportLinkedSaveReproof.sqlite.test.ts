import * as linked from '../dailyLinkedSource';
import * as diagnostics from '../dailyReportDataDiagnostics';
import { Alert } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { selectDailyAppleProvider } from '../testSupport/dailyReadAppleProvider';
import { createDailyReportFeature } from '../dailyReportFeature';
import { interactiveDailyMode } from '../dailyLinkConsent';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import {
  dailyFixtureLinkId,
  expectDailyLinkedReceipt,
} from '../testSupport/dailyLinkedRows';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import {
  edited,
  outside,
  proofProjection,
  readAtomicReportPersistence,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';
import { prepareDailyLinkedSaveProof } from '../testSupport/dailyLinkedSaveProofFixture';

jest.mock('../openDailyReportDatabase');

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  ['absent', 'none'],
  ['refused', 'none'],
  ['unasked', 'outside'],
  ['absent', 'outside'],
  ['refused', 'outside'],
  ['refused', 'included'],
  ['admitted', 'none'],
  ['admitted', 'outside'],
  ['admitted', 'linked'],
  ['admitted', 'linked-and-outside'],
  ['admitted', 'outside-then-linked'],
] as const)(
  'Daily terminal proof after %s link lookup and %s mutation',
  async (link, mutation) => {
    const db = openSqliteTestDatabase(':memory:');
    try {
      const { database } = db;
      const repository = createRecordRepository(database);
      const {
        memory,
        rawMemory,
        originalMemory,
        snapshot,
        checkedLink,
        retireLink,
        retryRaceDatabase,
      } = await prepareDailyLinkedSaveProof(database, link);
      const retryRace =
        mutation === 'outside-then-linked' ? retryRaceDatabase() : undefined;
      let interleaved = false;
      const post = diagnostics.postProviderProof;
      jest
        .spyOn(diagnostics, 'postProviderProof')
        .mockImplementation(async (signal, work) => {
          retryRace?.returned();
          const result = await post(signal, work);
          if (result === true && !interleaved && mutation !== 'none') {
            const before = await snapshot();
            if (mutation.startsWith('linked')) {
              expect(await checkedLink()).toMatchObject({ id: memory?.id });
              await retireLink();
            }
            if (mutation !== 'linked')
              await repository.put(
                'health_observation',
                mutation === 'included'
                  ? edited
                  : outside('unrelated-after-proof'),
              );
            const after = await snapshot();
            if (mutation !== 'linked')
              expect(after.sourceSnapshot.mutationGeneration).toBeGreaterThan(
                before.sourceSnapshot.mutationGeneration,
              );
            else
              expect(after.sourceSnapshot.mutationGeneration).toBe(
                before.sourceSnapshot.mutationGeneration,
              );
            expect(after.sourceSnapshot.deletionGeneration).toBe(
              before.sourceSnapshot.deletionGeneration,
            );
            expect(proofProjection(after) === proofProjection(before)).toBe(
              mutation !== 'included',
            );
            interleaved = true;
          }
          return result;
        });

      jest.useFakeTimers({
        now: Date.parse('2035-01-01T12:00:00Z'),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
      });
      const zone = Intl.DateTimeFormat().resolvedOptions();
      jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ ...zone, timeZone: 'UTC' });
      jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
        capture?.(() => true);
        return retryRace?.database ?? database;
      });
      const ask = jest
        .spyOn(Alert, 'alert')
        .mockImplementation((_title, _detail, buttons) => {
          buttons?.[1]?.onPress?.();
        });
      const retrieval = jest.spyOn(linked, 'readDailyLink');

      const bridge = apple.appleFoundationModelsNativeBridge;
      jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('1');
      jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
      jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
        status: 'available',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
      });
      let first = true;
      const generate = jest
        .spyOn(bridge, 'generate')
        .mockImplementation(async request => {
          const wire = serializeAppleRequest(request);
          if (first && link !== 'unasked') {
            first = false;
            expect(wire.toolNames).toContain(appDataReads.memory);
            return {
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [
                {
                  id: dailyFixtureLinkId(0),
                  name: appDataReads.memory,
                  arguments: { query: 'linked' },
                },
              ],
            };
          }
          if (link !== 'unasked') {
            expect(wire.nativeToolResults).toHaveLength(1);
            if (link === 'admitted') expectDailyLinkedReceipt(wire, 0);
            else
              expect(wire.nativeToolResults[0]?.result).toMatchObject({
                evidenceIds: [],
                readMetadata: {
                  items: [],
                  reason: 'no_matching_records_in_daily_report_window',
                },
              });
          }
          return {
            text: encodeDailyGraphResult({ indexes: [0] }),
            finishReason: 'complete',
            toolCalls: [],
          };
        });
      selectDailyAppleProvider(8192);
      const feature = createDailyReportFeature(
        { authorize: async () => 'renewal_required' },
        { createOperationRunId: () => 'terminal-proof', selectedAi: {} },
      );
      const identity = createDailyReportIdentity('2035-01-01', 'UTC');
      const started = feature.start(
        identity,
        interactiveDailyMode(reportRequest().mode),
      );
      if (started.status !== 'started') throw new Error(started.status);
      const outcome = await started.result;
      expect(interleaved).toBe(mutation !== 'none');
      retryRace?.verify();
      expect(ask).toHaveBeenCalledTimes(Number(link !== 'unasked'));
      if (link === 'admitted') {
        expect(retrieval.mock.calls.length).toBeGreaterThan(0);
        expect(await retrieval.mock.results[0]?.value).toMatchObject({
          id: memory?.id,
        });
      } else {
        expect(retrieval).toHaveBeenCalledTimes(Number(link !== 'unasked'));
        if (link === 'refused') {
          expect(retrieval.mock.calls[0]?.[5]).toEqual(expect.any(Function));
          expect(await retrieval.mock.results[0]?.value).toBeUndefined();
        }
        if (link === 'absent')
          expect(await retrieval.mock.results[0]?.value).toBeUndefined();
      }
      expect(generate).toHaveBeenCalledTimes(link === 'unasked' ? 1 : 2);
      expect(await rawMemory()).toEqual(originalMemory);

      const persisted = await readAtomicReportPersistence(
        database,
        'terminal-proof',
      );
      const saved = await createDailyReportStorage(database).lookup(identity);
      if (
        mutation === 'included' ||
        mutation.startsWith('linked') ||
        mutation === 'outside-then-linked'
      ) {
        expect(outcome).toMatchObject({
          status: 'failed',
          code: 'source_unconfirmed_after_dispatch',
        });
        expect(persisted).toEqual({ heads: [], row: [] });
        expect(saved.status).toBe('missing');
      } else {
        expect(outcome.status).toBe('completed');
        if (outcome.status !== 'completed') throw new Error('Missing report');
        const ids = outcome.report.observations.flatMap(item =>
          item.sourceReferences.map(reference => reference.recordId),
        );
        expect(ids).toEqual([reportObservation.id]);
        expect(persisted).toEqual({
          heads: [{ active_run_id: 'terminal-proof' }],
          row: [{ id: 'terminal-proof' }],
        });
        expect(saved).toMatchObject({
          status: 'saved',
          runId: 'terminal-proof',
          report: outcome.report,
        });
      }
    } finally {
      db.close();
    }
  },
);
