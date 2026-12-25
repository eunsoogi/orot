import type { EvidenceBatch } from '@orot/agent-runtime';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { parseHealthContextScope } from '../../../healthEvidence/healthContext/scope';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createRagConversationService } from '../ragConversationService';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { HealthObservationSchema } from '@orot/domain';
import { actualSendRetentionFixture } from './actualSendRetentionFixture';
import { assertSavedHeartRateSource } from './assertSavedHeartRateSource';
import { restoreColdConversationRegistry } from '../restoreColdConversationRegistry';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { presentEvidenceSource } from '../evidenceSourcePresentation';

const period = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-03T00:00:00Z',
};
/** The removed heart-rate tool's input for this synthetic period. */
export const scope = { category: 'resting_heart_rate', ...period };
/** The same request through `local-health-context`. */
export const healthWindow = {
  ...period,
  timeZone: 'UTC',
  heartRate: 'resting_heart_rate',
};
const fixtureBpm = 63;
export const record = HealthObservationSchema.parse({
  id: 'healthkit:restingHeartRate:private-source',
  effectiveAt: '2026-10-02T00:00:00Z',
  recordedAt: '2026-10-02T00:00:00Z',
  ingestedAt: '2026-10-02T00:00:00Z',
  provenance: {
    origin: 'imported',
    sourceRecordIds: ['private-source'],
    source: { system: 'healthkit' },
  },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: 'resting_heart_rate',
  value: { kind: 'quantity', amount: fixtureBpm, unit: 'count/min' },
});

type Fixture = Awaited<ReturnType<typeof actualSendRetentionFixture>>;

/** A saved heart-rate answer keeps its text and source. It opens and
 * restores from storage without a new read approval, and it is still not
 * replayed as prior dialogue. Return the restored handle for source checks. */
async function assertHeartRateRetention(
  f: Fixture['f'],
  data: Fixture['data'],
  acceptedSnapshot: ReturnType<LocalEvidenceReferenceRegistry['snapshot']>,
  signal: AbortSignal,
  answer: string,
) {
  await assertSavedHeartRateSource(f, data, answer);
  const saved = await f.storage.read('typed-answer');
  expect(saved?.answer).toContain(answer);
  expect(saved?.sources).toHaveLength(1);
  expect(saved?.sources[0]).toMatchObject({
    kind: 'health_context_period',
    scope: {
      window: { typedHeartRateCategory: 'resting_heart_rate', ...period },
    },
  });
  expect(
    await f.storage.readProtectedPromptHistory(
      'session',
      (await f.storage.activeSessionVersion('session'))!,
      ['typed-answer'],
      signal,
    ),
  ).toEqual([]);
  const restored = await restoreColdConversationRegistry({
    snapshot: acceptedSnapshot,
    sources: saved!.sources,
    data,
    signal,
  });
  const [entry] = restored.snapshot().entries;
  const opened = await restored.readSource(entry!.alias, signal);
  if (opened.status !== 'available')
    throw new Error('The saved heart-rate source did not open.');
  expect(JSON.stringify(presentEvidenceSource(opened.document))).toContain(
    String(fixtureBpm),
  );
  return { saved: saved!, restored, reference: entry!.alias };
}

const operationRunId = 'synthetic-heart-rate-turn';
export const answer = 'Synthetic resting heart-rate answer';

/** `earlier` saves the evidence exactly as the removed typed tool registered
 * it: the same UTC scope through the same health-context builder. `current`
 * reads the same category through local-health-context. */
export async function reopenHeartRateAnswer(mode: 'earlier' | 'current') {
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
        expect(batch.items[0]!.content).toContain(
          '"평균 심박수":' + fixtureBpm,
        );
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
    const opened = await assertHeartRateRetention(
      f,
      data,
      acceptedSnapshot!,
      controller.signal,
      answer,
    );
    return { f, data, ...opened };
  } catch (error) {
    f.close();
    throw error;
  }
}
