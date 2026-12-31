import type { ConsentDecision } from '@orot/agent-runtime';
import { providerSuccess } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { captureColdRagConversationState } from '../../aiFeatures/integration/coldRagConversationState';
import { conversationReadsDeleted } from '../../aiFeatures/integration/conversationReadsDeleted';
import { refuseDeletedReads } from '../../aiFeatures/integration/refuseDeletedReads';
import { buildMemoryEvidence } from '../../aiFeatures/integration/memoryEvidence';
import {
  coldRagFactoryFixture,
  emptyLegacyColdCompletion,
} from '../../aiFeatures/integration/testSupport/coldRagFactoryFixture';
import { runContinuableConversationWorkflow } from '../../ragConversation/conversationWorkflowContinuation';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { wereDeleted } from '../readRecordsDeleted';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { Flow } from './lateMemoryWrites';

export const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};

/** A new request, as the conversation starts it. */
export async function startRequest(
  database: SqlDatabase,
  question: string,
  { requestId, sessionId, sessionVersion } = identity,
) {
  const storage = createConversationArtifactStorage(database);
  await storage.createSession(sessionId, await storage.currentGeneration());
  await storage.startRequest({
    id: requestId,
    sessionId,
    sessionVersion,
    question,
    createdAt: '2026-11-14T00:00:00.000Z',
  });
  return storage;
}

/** A saved memory as admitted evidence, with its real reader and check. The
 * search also registers the other memories, as it does for the app. */
export async function memoryEvidence(
  database: SqlDatabase,
  registry: Awaited<ReturnType<typeof coldRagFactoryFixture>>['registry'],
  id: string | 'everything found' = 'memory',
) {
  const storage = new SqlCipherAgentMemoryStorage(database);
  const records = await storage.listRecords();
  const found = await buildMemoryEvidence({ records, storage, registry });
  const items = found.items.filter(
    item =>
      id === 'everything found' || registry.resolve(item)?.sourceId === id,
  );
  if (id !== 'everything found') expect(items).toHaveLength(1);
  return { items, coverage: [], conflicts: [] };
}

/** The app never saves how to continue an answer with this evidence. */
const refuseSnapshot = (
  registry: Awaited<ReturnType<typeof coldRagFactoryFixture>>['registry'],
) =>
  registry.addReference({
    reference: {
      sourceKind: 'personal_record',
      sourceId: 'appointment',
      sourceRevision: 'r',
      evidenceId: 'appointment',
      evidenceRevision: 'r',
      locator: { kind: 'live_next_appointment' },
      effectiveTime: null,
      reviewState: 'reviewed',
    },
    validate: async () => true,
    readSource: async () => ({ status: 'unavailable' }),
  });

/** The real workflow of an answer that reads the memory. Only the model and the
 * transfer consent are synthetic. It answers, waits for a decision, or waits
 * and then continues in the open app. `sent` collects what the model receives,
 * and `decide` answers the question for the transfer consent. */
export const answerFromMemory =
  (
    mode: 'answer' | 'pause' | 'continue',
    {
      reads = 'memory',
      snapshot = true,
      owner = identity,
      sent = [] as string[],
      signal = undefined as AbortSignal | undefined,
      whilePaused = async () => {},
      decide = async (): Promise<ConsentDecision> => 'authorized',
    } = {},
  ): Flow =>
  async (database, typeLater) => {
    const f = await coldRagFactoryFixture();
    const storage = await startRequest(database, f.options.request, owner);
    let evidence: Awaited<ReturnType<typeof memoryEvidence>>;
    try {
      evidence = await memoryEvidence(database, f.registry, reads);
    } catch {
      return 'not read'; // Deleted before the answer could read it.
    }
    if (!snapshot) refuseSnapshot(f.registry);
    const options = {
      ...f.options,
      initialSearch: undefined,
      initialEvidence: evidence,
      ...refuseDeletedReads(
        f.options.consent,
        conversationReadsDeleted(f.registry, wereDeleted(database)),
      ),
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
          sent.push(JSON.stringify(request));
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
    let waits = mode !== 'answer';
    f.authorize.mockImplementation(async () => {
      if (waits) pause();
      return decide();
    });
    const persisted = await storage.openWorkflowContinuation(
      owner,
      async input => ({
        ...(await captureColdRagConversationState({
          ...f,
          sessionId: owner.sessionId,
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
      signal ? { signal } : {},
      {
        persisted,
        bindPause: next => {
          pause = next;
        },
        waitForContinue: async () => {
          waits = false;
          await whilePaused();
          return mode === 'continue';
        },
      },
    ).then(
      result => result.status,
      () => 'failed',
    );
  };
