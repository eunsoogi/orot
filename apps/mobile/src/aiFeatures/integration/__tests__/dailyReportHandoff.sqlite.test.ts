import { streamFromComplete } from '../testSupport/streamFromComplete';
import { createRecordRepository } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import * as evidence from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import * as apple from '../../../providers/apple/nativeBridge';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import { dailySymptomReadFixture } from '../testSupport/dailySymptomReadFixture';
import * as persistence from '../dailyReportCandidatePersistence';
import {
  expectDailySdkDefault,
  singleObservationCall,
} from '../testSupport/dailyReadAppleProvider';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

afterEach(() => jest.restoreAllMocks());

test.each([
  'accepted',
  'accepted-native',
  'refused-native',
  'mutated-native',
  'changed-owner',
  'changed-epoch',
  'context-limit',
  'cancelled',
  'verbatim-symptom-native',
  'redacted-symptom-native',
  'mutated-symptom-native',
  'verbatim-symptom-narrow',
] as const)(
  'the local Daily handoff reproves the exact owner after availability (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { database } = connection;
      await prepareReportDatabase(database);
      const symptom = mode.includes('-symptom-')
        ? dailySymptomReadFixture
        : undefined;
      const records = createRecordRepository(database);
      const redacted = mode === 'redacted-symptom-native';
      const replacesSymptom = mode === 'mutated-symptom-native';
      if (symptom)
        await records.put('symptom_entry', {
          ...symptom,
          description: redacted
            ? symptom.description + ' ' + symptom.id
            : symptom.description,
        });
      const nativeWindow = mode.endsWith('-native') ? 8192 : 4096;
      const option = createAppleSelectionOption(
        'available',
        nativeWindow,
        true,
      );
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
            contextWindowTokens: nativeWindow,
          };
        });
      const generate = jest
        .spyOn(bridge, 'generate')
        .mockImplementation(async wire => {
          if (mode === 'context-limit')
            throw Object.assign(new Error('Synthetic overflow'), {
              code: 'CONTEXT_LIMIT_EXCEEDED',
            });
          if (mode === 'refused-native')
            throw Object.assign(new Error('Synthetic refusal'), {
              code: 'SAFETY_REFUSAL',
            });
          if (mode === 'mutated-native')
            await records.put('health_observation', {
              ...reportObservation,
              value: { kind: 'quantity', amount: 80, unit: 'count/min' },
            });
          if (replacesSymptom && symptom)
            await records.put('symptom_entry', { ...symptom, severity: 4 });
          const readName = symptom
            ? appDataReads.personal
            : appDataReads.health;
          if (
            wire.tools?.some(tool => tool.name === readName) &&
            !wire.messages.some(m => m.role === 'tool')
          ) {
            const reply = singleObservationCall();
            return {
              ...reply,
              toolCalls: reply.toolCalls.map(call => ({
                ...call,
                name: readName,
                arguments:
                  readName === appDataReads.personal
                    ? { query: 'symptom' }
                    : call.arguments,
              })),
            };
          }
          return {
            text: '{"type":"result","value":{"indexes":[0]}}',
            finishReason: 'complete',
            toolCalls: [],
          };
        });
      const stream = streamFromComplete(bridge);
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
      const request = {
        ...reportRequest(controller.signal),
        ...(symptom ? { scope: { sourceIds: [symptom.id] } } : {}),
      };
      const result = await service(request);
      const completed =
        mode === 'accepted' ||
        mode === 'accepted-native' ||
        (!!symptom && !replacesSymptom);
      const calls =
        mode === 'accepted' ||
        mode === 'accepted-native' ||
        (!!symptom && !replacesSymptom)
          ? 2
          : mode === 'context-limit' ||
              mode === 'refused-native' ||
              mode === 'mutated-native' ||
              replacesSymptom
            ? 1
            : 0;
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
                    : mode === 'mutated-native' || replacesSymptom
                      ? 'source_unconfirmed_after_dispatch'
                      : mode === 'refused-native'
                        ? 'provider_refused'
                        : 'provider_unavailable',
            },
      );
      expect(generate).toHaveBeenCalledTimes(calls);
      expect(read.mock.invocationCallOrder[0]).toBeLessThan(
        available.mock.invocationCallOrder[0]!,
      );
      if (mode === 'mutated-native' || replacesSymptom)
        expect(read.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
          generate.mock.invocationCallOrder[0]!,
        );
      expect(save).toHaveBeenCalledTimes(completed ? 1 : 0);
      expect(authorize).not.toHaveBeenCalled();
      // Every native send is the watched stream with the same Daily owner.
      expect(stream).toHaveBeenCalledTimes(generate.mock.calls.length);
      for (const [index, [wire, , capacity]] of generate.mock.calls.entries()) {
        expectDailySdkDefault(wire, capacity);
        expect(takeDailyAppleRequest(wire)).toEqual({
          dailyOwner: runId,
          dailyProtection: '7',
        });
        expect(takeDailyAppleRequest(wire)).toBeNull();
        expect(JSON.stringify(wire)).not.toContain(runId);
        const ready = available.mock.invocationCallOrder[index]!;
        const dispatched = generate.mock.invocationCallOrder[index]!;
        expect(
          read.mock.invocationCallOrder.some(
            proof => ready < proof && proof < dispatched,
          ),
        ).toBe(true);
      }
      expect(route.stream).toHaveBeenCalledTimes(available.mock.calls.length);
      expect(route.graph).toHaveBeenCalledTimes(1);
      expect(route.steps.get('invokeResponder')).toHaveBeenCalledTimes(1);
      expect(route.steps.get('executeSearch')).toHaveBeenCalledTimes(
        completed ? 1 : 0,
      );
      expect(route.steps.get('invokeRevision')).toHaveBeenCalledTimes(
        completed ? 1 : 0,
      );
      if (symptom && completed) {
        const saved = await service(request);
        expect(saved).toMatchObject({
          status: 'reused',
          context: {
            sourceSnapshot: {
              records: [
                expect.objectContaining({
                  source: 'symptom_entry',
                  recordId: symptom.id,
                }),
              ],
            },
          },
        });
        expect(generate).toHaveBeenCalledTimes(calls);
      }
    } finally {
      connection.close();
    }
  },
);
