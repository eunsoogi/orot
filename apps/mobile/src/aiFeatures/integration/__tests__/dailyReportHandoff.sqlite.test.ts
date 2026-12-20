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
import {
  dailySymptomReadFixture,
  expectDailySymptomWire,
} from '../testSupport/dailySymptomReadFixture';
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
      const readsSymptom = redacted || mode === 'verbatim-symptom-narrow';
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
              })),
            };
          }
          return {
            text: '{"indexes":[0]}',
            finishReason: 'complete',
            toolCalls: [],
          };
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
        mode === 'accepted' || readsSymptom
          ? 2
          : mode === 'context-limit' || nativeWindow === 8192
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
      expect(read).toHaveBeenCalledTimes(
        mode === 'accepted' || readsSymptom
          ? 7
          : mode === 'accepted-native' || mode === 'mutated-native' || symptom
            ? 4
            : calls
              ? 3
              : 2,
      );
      expect(save).toHaveBeenCalledTimes(completed ? 1 : 0);
      expect(authorize).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
      for (const [index, [wire, , capacity]] of generate.mock.calls.entries()) {
        expectDailySdkDefault(wire, capacity);
        if (nativeWindow === 8192)
          expect(wire.tools?.map(tool => tool.name) ?? []).not.toContain(
            'local-health-context',
          );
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
        completed || mode === 'mutated-native' || replacesSymptom ? 1 : 0,
      );
      if (symptom) {
        expectDailySymptomWire(
          generate.mock.calls.map(([offer]) => offer),
          redacted ? 'redacted' : readsSymptom ? 'retained' : 'omitted',
        );
        if (completed) {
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
      }
    } finally {
      connection.close();
    }
  },
);
