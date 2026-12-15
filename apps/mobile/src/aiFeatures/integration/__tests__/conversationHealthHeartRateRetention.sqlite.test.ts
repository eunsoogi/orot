import type { EvidenceBatch } from '@orot/agent-runtime';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { parseHealthContextScope } from '../../../healthEvidence/healthContext/scope';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import {
  assertHeartRateRetention,
  fixtureBpm,
  healthWindow,
  record,
  scope,
} from '../testSupport/heartRateRetentionFixture';
import { actualSendRetentionFixture } from '../testSupport/actualSendRetentionFixture';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';

jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
  }),
}));
const operationRunId = 'synthetic-heart-rate-turn';
const answer = 'Synthetic resting heart-rate answer';

/** `earlier` saves the evidence exactly as the removed typed tool registered
 * it: the same UTC scope through the same health-context builder. `current`
 * reads the same category through local-health-context. */
test.each(['earlier', 'current'] as const)(
  'a saved %s heart-rate answer keeps its answer and opens its source',
  async mode => {
    const { f, data } = await actualSendRetentionFixture('one');
    data.readHealthContext = createLocalEvidenceData(
      guardedNativeDatabase(f.database),
    ).readHealthContext!;
    const { consent, selected } = publicEvidenceFixture();
    const controller = new AbortController();
    const registry = new LocalEvidenceReferenceRegistry();
    try {
      await f.repository.put('health_observation', record);
      let acceptedSnapshot:
        ReturnType<LocalEvidenceReferenceRegistry['snapshot']> | undefined;
      const send = createRagConversationService({
        consent,
        queryConsent: { authorize: async () => 'denied' },
        externalEvidence: {
          search: async () => {
            throw new Error('Unexpected external search.');
          },
        },
        loadLocalData: async () => data,
        selectedAi: async () => selected,
        registry,
        createOperationRunId: () => operationRunId,
        ragRunner: async options => {
          let batch: EvidenceBatch;
          if (mode === 'earlier') {
            const typed = parseHealthContextScope({
              kind: 'health_context_period',
              version: 1,
              topic: 'measurements',
              window: {
                fromInclusive: scope.fromInclusive,
                toExclusive: scope.toExclusive,
                timeZone: 'UTC',
                typedHeartRateCategory: scope.category,
              },
            })!;
            const read = data.readHealthContext!;
            const report = await read(
              typed.window,
              [typed.topic],
              controller.signal,
            );
            batch = {
              items: [
                registerHealthContextEvidence({
                  read,
                  scope: typed,
                  report,
                  registry,
                }),
              ],
              coverage: [],
              conflicts: [],
            };
          } else {
            const tool = options.workflow.tools.find(
              item => item.id === 'local-health-context',
            )!;
            const result = await tool.search({
              operationRunId,
              operationKey: 'heart-rate-read',
              input: tool.parseInput({ window: healthWindow })!,
              signal: controller.signal,
              allowedScope: { sourceKinds: ['personal_record'] },
              resultLimit: 6,
              maxPayloadBytes: 20480,
            });
            if ('status' in result) throw new Error('Expected a batch.');
            batch = result;
          }
          expect(batch.items).toHaveLength(1);
          expect(batch.items[0]!.content).toContain('"meanBpm":' + fixtureBpm);
          acceptedSnapshot = registry.snapshot();
          options.onValidatedEvidence?.(batch.items);
          return { status: 'answer', answer, citations: batch.items };
        },
      });
      const save: RagConversationObserver['onRetentionCandidate'] =
        async candidate => {
          await f.storage.append({
            ...candidate,
            id: 'typed-answer',
            sessionId: 'session',
            createdAt: '2026-11-02T00:00:00.000Z',
            status: 'complete',
          });
        };
      await send(
        '휴식기 심박수의 이틀 평균을 알려주세요',
        [],
        controller.signal,
        {
          retentionSession: {
            id: 'session',
            version: (await f.storage.activeSessionVersion('session'))!,
          },
          retentionRequestId: 'typed-request',
          inputOrigin: 'composer',
          onRetentionCandidate: save,
        },
      );
      await assertHeartRateRetention(
        f,
        data,
        acceptedSnapshot!,
        controller.signal,
        answer,
      );
    } finally {
      f.close();
    }
  },
);
