import { DAILY_ON_DEVICE_BASE_READ_CONSENT as usableTools } from '../dailyReportToolOffer';
import { dailyOfferedTools } from '../testSupport/dailyOfferedReads';
import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import {
  dailyReadAppleProvider,
  selectDailyAppleProvider,
} from '../testSupport/dailyReadAppleProvider';
import { createDailyReportIdentity } from '@orot/domain';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createDailyReportFeature } from '../dailyReportFeature';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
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
      const {
        prefix,
        supplement,
        excerpt,
        appointment,
        readSources,
        originalSources,
        controller,
        projections,
        bridge,
        epoch,
        cancel,
      } = await prepareDailyAppleOwnerFixture(database);
      // A read outside the report's consent, or a save with nothing to save.
      const denied = mode === 'write' || refused.some(name => name === mode);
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
      const result = await started.result;
      const { index, heart, plan } = model.indexes;
      const saved = await readAtomicReportPersistence(database, runId);
      const delivered = mode === 'read' || mode === 'invalid-source';
      // Count the original supplemental projection independently of callback delivery or saving.
      const reads = projections.mock.calls.filter(([, , facts]) =>
        facts.some(fact => fact.modelText === prefix + supplement),
      );
      expect(reads).toHaveLength(denied || mode === 'cancel-before' ? 0 : 1);
      expect(generate).toHaveBeenCalledTimes(
        mode === 'cancel-before'
          ? 0
          : mode === 'read'
            ? 5
            : delivered
              ? 3
              : denied
                ? 2
                : 1,
      );
      if (denied) {
        const correction = serializeAppleRequest(generate.mock.calls[1]![0]);
        expect(correction.nativeToolResults).toEqual([
          {
            toolCallId: 'synthetic-call',
            result:
              mode === 'local-health-context'
                ? expect.objectContaining({
                    items: [],
                    status: 'out_of_window',
                    reason: 'requested_window_outside_daily_report_window',
                  })
                : mode === 'write'
                  ? expect.objectContaining({ status: 'nothing_to_act_on' })
                  : { status: 'outside_consent', usableTools },
          },
        ]);
        expect(correction.prompt).not.toContain(supplement);
        expect(cancel).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          status: 'failed',
          code: 'malformed_output',
        });
      }
      if (mode !== 'cancel-before') {
        const offer = serializeAppleRequest(generate.mock.calls[0]![0]);
        expect(offer.toolNames).toEqual(dailyOfferedTools);
        expect(offer.prompt).not.toContain(supplement);
        expect(index).toBeGreaterThanOrEqual(0);
        if (!delivered && !denied) expect(cancel).toHaveBeenCalled();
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
      const earlier = serializeAppleRequest(generate.mock.calls[3]![0]);
      expect(
        earlier.nativeToolResults.map(receipt => receipt.toolCallId),
      ).toEqual(['lookup-1']);
      expect(completed.nativeToolCalls.map(call => call.id)).toEqual([
        'h0',
        'lookup-2',
      ]);
      expect(completed.nativeToolResults).toEqual([
        {
          toolCallId: 'h0',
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
        recordId: excerpt.id,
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
