import type { JsonObject } from '@orot/model-runtime';
import { createDailyReportIdentity } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createDailyReportFeature } from '../dailyReportFeature';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import { selectDailyAppleProvider } from '../testSupport/dailyReadAppleProvider';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  numericProbeCases,
  containsNumericFact,
  seedOutsideNumericProbe,
  outsideNumericProbeId,
} from '../testSupport/dailyNumericAdmissionFixture';
import { materialConceptWord } from '../materialWords';

jest.mock('../openDailyReportDatabase');

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

// Stock Apple adapter and protected Daily owner; only SDK callbacks are synthetic.
test.each(numericProbeCases)(
  'Daily Apple numeric callback: $name',
  async scenario => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { database } = connection;
      const { bridge, readSources, originalSources } =
        await prepareDailyAppleOwnerFixture(database);
      await seedOutsideNumericProbe(database);
      jest.useFakeTimers({
        now: Date.parse('2035-01-01T12:00:00Z'),
        doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
      });
      const zone = Intl.DateTimeFormat().resolvedOptions();
      jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({
          ...zone,
          timeZone: 'UTC',
        });
      jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
        capture?.(() => true);
        return database;
      });
      jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
        status: 'available',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
      });
      let heartIndex = -1;
      let count = 0;
      let terminal = 0;
      const receipts: ReturnType<
        typeof serializeAppleRequest
      >['nativeToolResults'][number][] = [];
      const generate = jest
        .spyOn(bridge, 'generate')
        .mockImplementation(async request => {
          const wire = serializeAppleRequest(request);
          count++;
          if (count === 1) {
            expect(wire.toolNames).toContain(appDataReads.health);
            const user = request.messages.find(
              message => message.role === 'user',
            );
            if (user?.role !== 'user' || typeof user.content !== 'string')
              throw new Error('Missing owned Daily payload');
            const facts = JSON.parse(user.content).facts as {
              index: number;
              text: string;
            }[];
            heartIndex =
              facts.find(
                fact =>
                  fact.text.includes(materialConceptWord('heart_rate')) &&
                  fact.text.includes('72'),
              )?.index ?? -1;
            if (heartIndex < 0)
              throw new Error('Missing original synthetic measurement');
          }
          if (wire.nativeToolResults.length) {
            receipts.push(...wire.nativeToolResults);
            terminal++;
            return {
              text: JSON.stringify({
                type: 'result',
                value: { indexes: [heartIndex] },
              }),
              toolCalls: [],
              finishReason: 'complete',
            };
          }
          if (count > 2) throw new Error('Unexpected repeated correction');
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: count === 1 ? 'first-health' : 'corrected-health',
                name: appDataReads.health,
                arguments: (count === 1
                  ? scenario.initial
                  : scenario.corrected) as unknown as JsonObject,
              },
            ],
          };
        });
      selectDailyAppleProvider(8192);
      const runId = 'daily-native-numeric';
      const feature = createDailyReportFeature(
        { authorize: async () => 'renewal_required' },
        { createOperationRunId: () => runId, selectedAi: {} },
      );
      const identity = createDailyReportIdentity('2035-01-01', 'UTC');
      const started = feature.start(identity, reportRequest().mode);
      if (started.status !== 'started') throw new Error(started.status);
      const result = await started.result;
      expect(await readSources()).toEqual(originalSources);
      const persisted = await readAtomicReportPersistence(database, runId);
      if (!scenario.accept) {
        expect(result.status).toBe('failed');
        expect(terminal).toBe(0);
        expect(receipts).toHaveLength(0);
        expect(persisted).toEqual({ heads: [], row: [] });
        expect(generate.mock.calls.length).toBeLessThanOrEqual(2);
        return;
      }
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') throw new Error(result.status);
      expect(receipts).toHaveLength(1);
      expect(JSON.stringify(receipts)).not.toContain(outsideNumericProbeId);
      expect(terminal).toBe(1);
      if (scenario.name.startsWith('optional-empty')) {
        expect(generate).toHaveBeenCalledTimes(3);
        expect(receipts[0]?.toolCallId).toBe('corrected-health');
      }
      if ('numeric' in scenario)
        expect(containsNumericFact(receipts[0]?.result, scenario.numeric)).toBe(
          true,
        );
      const cited = result.report.observations.flatMap(
        item => item.sourceReferences,
      );
      expect(cited.map(row => row.recordId)).not.toContain(
        outsideNumericProbeId,
      );
      expect(cited).toContainEqual({
        source: 'health_observation',
        recordId: reportObservation.id,
      });
      expect(persisted).toEqual({
        heads: [{ active_run_id: runId }],
        row: [{ id: runId }],
      });
      expect(
        await createDailyReportStorage(database).lookup(identity),
      ).toMatchObject({
        status: 'saved',
        runId,
        report: result.report,
      });
    } finally {
      connection.close();
    }
  },
);
