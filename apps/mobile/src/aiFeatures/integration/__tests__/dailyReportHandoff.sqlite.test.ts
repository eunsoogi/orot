import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import * as evidence from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import * as apple from '../../../providers/apple/nativeBridge';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import * as persistence from '../dailyReportCandidatePersistence';
import { singleObservationCall } from '../testSupport/dailyReadAppleProvider';
import {
  prepareReportDatabase,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

afterEach(() => jest.restoreAllMocks());

test.each([
  'accepted',
  'changed-owner',
  'changed-epoch',
  'context-limit',
  'cancelled',
] as const)(
  'the local Daily handoff reproves the exact owner after availability (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { database } = connection;
      await prepareReportDatabase(database);
      const option = createAppleSelectionOption('available', 4096, true);
      const { provider, modelId } = option;
      const runId = 'synthetic-owned-daily';
      const controller = new AbortController();
      let live = true;
      const epoch = jest
        .spyOn(apple, 'dailyAppleProtection')
        .mockReturnValue('7');
      const bridge = apple.appleFoundationModelsNativeBridge;
      const read = jest.spyOn(evidence, 'readDailyReportSnapshot');
      const save = jest.spyOn(persistence, 'persistDailyReportCandidate');
      const available = jest
        .spyOn(bridge, 'getAvailability')
        .mockImplementation(async () => {
          if (mode === 'changed-owner') live = false;
          if (mode === 'changed-epoch') epoch.mockReturnValue('8');
          if (mode === 'cancelled') controller.abort();
          return {
            status: 'available',
            nativeContextAdmission: true,
            contextWindowTokens: 4096,
          };
        });
      const generate = jest
        .spyOn(bridge, 'generate')
        .mockImplementation(async wire => {
          if (mode === 'context-limit')
            throw Object.assign(new Error('Synthetic overflow'), {
              code: 'CONTEXT_LIMIT_EXCEEDED',
            });
          return wire.messages.some(m => m.role === 'tool')
            ? {
                text: '{"indexes":[0]}',
                finishReason: 'complete',
                toolCalls: [],
              }
            : singleObservationCall();
        });
      const stream = jest.spyOn(bridge, 'stream');
      const route = observeConversationGraph();
      const authorize = jest.fn();
      const service = createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        openNativeDailyDocumentOwner: dailyDocumentOwner(() => live),
        resolveSelected: async () => ({
          status: 'ready',
          option,
          provider,
          modelId,
          selection: { providerId: provider.id, modelId },
          remoteProcessing: false,
          recipient: 'on-device',
          onDeviceSelectionWitness: {
            isCurrent: () => live,
            subscribe: () => () => {},
          },
        }),
        consent: { authorize },
      });
      const result = await service(reportRequest(controller.signal));
      const completed = mode === 'accepted';
      const calls = completed ? 2 : mode === 'context-limit' ? 1 : 0;
      expect(result).toMatchObject(
        completed
          ? { status: 'completed' }
          : {
              status: 'failed',
              code:
                mode === 'context-limit'
                  ? 'budget_exceeded'
                  : mode === 'cancelled'
                    ? 'cancelled'
                    : 'provider_unavailable',
            },
      );
      expect(generate).toHaveBeenCalledTimes(calls);
      expect(read).toHaveBeenCalledTimes(completed ? 7 : calls ? 3 : 2);
      expect(save).toHaveBeenCalledTimes(completed ? 1 : 0);
      expect(authorize).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
      for (const [index, [wire, , capacity]] of generate.mock.calls.entries()) {
        expect(capacity).toBe(4096);
        expect(takeDailyAppleRequest(wire)).toEqual({
          dailyOwner: runId,
          dailyProtection: '7',
        });
        expect(takeDailyAppleRequest(wire)).toBeNull();
        expect(JSON.stringify(wire)).not.toContain(runId);
        const handoff = read.mock.invocationCallOrder[2 + index * 2]!;
        expect(available.mock.invocationCallOrder[index]).toBeLessThan(handoff);
        expect(handoff).toBeLessThan(generate.mock.invocationCallOrder[index]!);
      }
      expect(route.model).toHaveBeenCalledTimes(available.mock.calls.length);
      expect(route.graph).toHaveBeenCalledTimes(1);
      expect(route.steps.get('publish_daily')).toHaveBeenCalledTimes(
        completed ? 1 : 0,
      );
    } finally {
      connection.close();
    }
  },
);
