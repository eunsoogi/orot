import { providerSuccess } from '@orot/model-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openLocalStorage } from '../../../storage/secureDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { bindBesideDeclared } from '../../../conversationTools/offeredToolCompletion';
import { conversationHistoryAction } from '../conversationHistoryAction';
import { captureColdRagConversationState } from '../coldRagConversationState';
import { coldRagFactoryFixture } from './coldRagFactoryFixture';

/** Keep the request separate so tests can seed retained turns before admission. */
export async function coldHistorySession(database: SqlDatabase) {
  jest
    .mocked(openLocalStorage)
    .mockResolvedValue(createRecordRepository(database));
  const storage = createConversationArtifactStorage(database);
  await storage.createSession('session', await storage.currentGeneration());
  const owner = {
    requestId: 'request',
    sessionId: 'session',
    sessionVersion: 0,
  };
  const question = '작년에 수술을 받은 것 같아요.';
  return { storage, owner, question };
}

type Session = Awaited<ReturnType<typeof coldHistorySession>>;

/** The caller owns the SQLite connection, save spy and crash boundary. */
export async function startColdHistory(
  database: SqlDatabase,
  { storage, question }: Session,
  prepareData?: Parameters<typeof coldRagFactoryFixture>[1],
) {
  await storage.startRequest({
    id: 'request',
    sessionId: 'session',
    sessionVersion: 0,
    question,
    createdAt: '2026-11-15T00:00:00.000Z',
  });
  const search = {
    version: 1,
    status: 'consent_required',
    charged: true,
  } as const;
  const f = await coldRagFactoryFixture(search, prepareData);
  const signal = new AbortController().signal;
  f.local.data.openConversationArtifactStorage = async () => storage;
  Object.assign(f.local.data, {
    manualHistory: createRecordRepository(database).manualHistory,
  });
  return { f, signal, search };
}

/** The first model response proposes a single write. Replay may resume after it. */
export function historyActionReply(calls: number, question: string) {
  return calls === 1
    ? providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'action-call',
            name: 'save-past-health-history',
            arguments: { userMessage: question },
          },
        ],
      })
    : providerSuccess({
        text: JSON.stringify({
          type: 'result',
          value: { answerKind: 'conversation', answer: '확인했습니다.' },
          citations: [],
        }),
        finishReason: 'complete' as const,
        toolCalls: [],
      });
}

type Factory = Awaited<ReturnType<typeof coldRagFactoryFixture>>;

/** Capture live evidence and the same continuation inputs used by the graph.
 * Every case owns its counters, decisions, history and reconstruction arrays. */
export function coldHistoryTurn({
  f,
  provider,
  observer,
  question,
  signal,
  prior = [],
  search,
}: {
  f: Factory;
  provider: Factory['selected']['provider'];
  observer: Parameters<typeof conversationHistoryAction>[0]['observer'];
  question: string;
  signal: AbortSignal;
  search?: Awaited<ReturnType<typeof startColdHistory>>['search'];
  prior?: readonly { question: string; answer: string }[];
}) {
  f.dependencies.selectedAi.mockResolvedValue({ ...f.selected, provider });
  const options = {
    ...f.options,
    provider,
    request: question,
    initialSearch: undefined,
    ...bindBesideDeclared(
      f.options,
      conversationHistoryAction({
        data: f.local.data,
        registry: f.registry,
        observer,
        question,
        admittedQuestions: prior.map(row => row.question),
      }),
    ),
  };
  const completion = {
    version: 1,
    entryContext: null,
    priorDialogue: prior.map(row => ({
      question: row.question,
      answer: row.answer,
    })),
    priorUserReports: [],
    historySources: [],
    reportReferences: [],
    localRetrievalFailed: false,
  };
  const capture = async (input: {
    knownCallIds: readonly string[];
    evidenceBatches?: readonly import('@orot/agent-runtime').EvidenceBatch[];
  }) => ({
    publicSearch: search ?? {
      version: 1,
      status: 'consent_required',
      charged: true,
    },
    completion,
    ...(await captureColdRagConversationState({
      registry: f.registry,
      tracker: f.tracker,
      external: f.external,
      sessionId: 'session',
      operationRunId: 'run',
      knownCallIds: input.knownCallIds,
      batches: input.evidenceBatches!,
      options,
      signal,
    })),
  });
  return { options, completion, capture };
}
