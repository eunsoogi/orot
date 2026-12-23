import { providerSuccess } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { captureColdRagConversationState } from '../../aiFeatures/integration/coldRagConversationState';
import { buildMemoryEvidence } from '../../aiFeatures/integration/memoryEvidence';
import {
  coldRagFactoryFixture,
  emptyLegacyColdCompletion,
} from '../../aiFeatures/integration/testSupport/coldRagFactoryFixture';
import { runContinuableConversationWorkflow } from '../../ragConversation/conversationWorkflowContinuation';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { Flow } from './lateMemoryWrites';

export const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};

/** A new request, as the conversation starts it. */
export async function startRequest(database: SqlDatabase, question: string) {
  const storage = createConversationArtifactStorage(database);
  await storage.createSession('session', await storage.currentGeneration());
  await storage.startRequest({
    id: 'request',
    sessionId: 'session',
    sessionVersion: 0,
    question,
    createdAt: '2026-11-14T00:00:00.000Z',
  });
  return storage;
}

/** The saved memory as admitted evidence, with its real reader and check. */
export async function memoryEvidence(
  database: SqlDatabase,
  registry: Awaited<ReturnType<typeof coldRagFactoryFixture>>['registry'],
) {
  const storage = new SqlCipherAgentMemoryStorage(database);
  const records = await storage.listRecords();
  const { items } = await buildMemoryEvidence({ records, storage, registry });
  expect(items).toHaveLength(1);
  return { items, coverage: [], conflicts: [] };
}

/** The real workflow of an answer that reads the memory. Only the model and the
 * transfer consent are synthetic. */
export const answerFromMemory =
  (
    mode: 'answer' | 'pause' | 'resume',
    watch: { modelInput?(input: string): void; resuming?(): void } = {},
  ): Flow =>
  async (database, typeLater) => {
    const f = await coldRagFactoryFixture();
    const storage = await startRequest(database, f.options.request);
    let evidence: Awaited<ReturnType<typeof memoryEvidence>>;
    try {
      evidence = await memoryEvidence(database, f.registry);
    } catch {
      return 'not read'; // Deleted before the answer could read it.
    }
    const options = {
      ...f.options,
      initialSearch: undefined,
      initialEvidence: evidence,
      execution: {
        ...f.options.execution,
        allowedScope: {
          sourceKinds: [
            'external_medical',
            'reviewed_memory',
            'personal_record',
            'generated_artifact',
          ] as const,
        },
      },
      provider: {
        ...f.options.provider,
        stream: undefined,
        generate: async (request: unknown) => {
          watch.modelInput?.(JSON.stringify(request));
          return providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: { answerKind: 'conversation', answer: 'Synthetic' },
              citations: [],
            }),
            toolCalls: [],
            finishReason: 'complete' as const,
          });
        },
      },
    };
    let pause = () => {};
    let resumed = false;
    f.authorize.mockImplementation(async () => {
      if (mode !== 'answer' && !resumed) pause();
      return 'authorized';
    });
    const persisted = await storage.openWorkflowContinuation(
      identity,
      async input => ({
        ...(await captureColdRagConversationState({
          ...f,
          sessionId: 'session',
          operationRunId: 'run',
          options,
          signal: f.controller.signal,
          batches: input.evidenceBatches!,
          knownCallIds: input.knownCallIds,
        })),
        completion: emptyLegacyColdCompletion,
      }),
    );
    typeLater(async () =>
      persisted.operationJournal?.steering?.enqueue('later', 'Typed later'),
    );
    return runContinuableConversationWorkflow(
      options,
      {},
      {
        persisted,
        bindPause: next => {
          pause = next;
        },
        waitForContinue: async () => {
          const again = mode === 'resume' && !resumed;
          resumed = true;
          watch.resuming?.();
          return again;
        },
      },
    ).then(
      result => result.status,
      () => 'failed',
    );
  };
