import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import {
  localData,
  selectionStore,
} from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureLocalData } from '../../../aiFeatures/integration/localData';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import {
  SYNTHETIC_HEALTH_END_AT,
  SYNTHETIC_HEALTH_TIME_ZONE,
} from '../../../healthEvidence/healthContext/testSupport/healthToolLatency/syntheticHealthShapes';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { RagConversationObserver } from '../../conversationObserver';
import {
  takeAcceptedAnswerKind,
  type AcceptedAnswerKind,
} from './appleTurnAcceptedAnswer';
import type { AppleTurnScenario } from './appleTurnScenarios';

export interface AppleTurnOutcome {
  readonly status: string;
  /** The kind of the answer that the app finally accepted. */
  readonly validatedAnswerKind?: AcceptedAnswerKind;
  readonly startedAt: number;
  /** First reviewed opening or first answer text the observer received. */
  readonly firstVisibleAt?: number;
  readonly firstVisibleKind?: 'first_reply' | 'answer' | 'final';
  readonly finishedAt: number;
}

const { performance: clock } = require('node:perf_hooks') as {
  performance: { timeOrigin: number; now(): number };
};
/** Epoch milliseconds from the process clock, aligned with the host's times. */
const now = () => clock.timeOrigin + clock.now();

/** Production Conversation services over a synthetic health database. Memory,
 * documents and personal search use the existing empty in-memory fixtures. */
export async function appleTurnServices(raw: SqlDatabase) {
  const owner = guardedNativeDatabase(raw);
  await completeCanonicalLocalStorageSetup(
    owner,
    createRecordRepository(owner),
    () => true,
  );
  const database = agentMemoryDatabaseFacade(owner);
  const storage = createConversationArtifactStorage(database);
  const evidence = createLocalEvidenceData(database);
  const resolveWindow = evidence.resolveHealthContextWindow!;
  // As in firstAnswerProfileServices: the real health-context reader and
  // window over the synthetic records; other sources keep the empty fixtures.
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    readHealthContext: evidence.readHealthContext,
    manualHistory: evidence.manualHistory,
    // The synthetic calendar belongs to one fixed zone, as in the #3868 harness.
    resolveHealthContextWindow: (signal, endAt) =>
      resolveWindow(signal, endAt, SYNTHETIC_HEALTH_TIME_ZONE),
    openConversationArtifactStorage: async () => storage,
  };
  const selection = {
    providerId: APPLE_PROVIDER_ID,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  };
  const { sendRagMessage } = createAiFeatureServices(
    { authorize: async () => 'authorized' },
    {
      selectedAi: { selectionStore: selectionStore(selection) },
      loadLocalData: async () => data,
      summaryStorage: async () => createSymptomSummaryStorage(database),
      externalQueryConsent: { authorize: async () => 'denied' },
    },
  );
  const live: { session?: Session } = {};
  return { sendRagMessage, storage, live };
}

/** Restore a separate snapshot of the same invented dialogue before timing.
 * The app reads and budgets prior turns from the active session. */
async function priorSession(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  history: AppleTurnScenario['history'],
  id: string,
) {
  if (!history.length) return undefined;
  const session = await openSession(storage, id);
  for (let i = 0; i < history.length; i += 2) {
    const question = history[i];
    const answer = history[i + 1];
    if (question?.role !== 'user' || answer?.role !== 'assistant')
      throw new TypeError(
        'Each prior exchange needs a question and an answer.',
      );
    await saveExchange(
      storage,
      session,
      i / 2 + 1,
      question.content,
      answer.content,
    );
  }
  return session;
}

type Storage = ReturnType<typeof createConversationArtifactStorage>;
type Session = NonNullable<RagConversationObserver['retentionSession']>;

async function openSession(storage: Storage, id: string): Promise<Session> {
  const generation = await storage.currentGeneration();
  return { id, version: await storage.createSession(id, generation) };
}

async function saveExchange(
  storage: Storage,
  session: Session,
  turn: number,
  question: string,
  answer: string,
) {
  const row = {
    id: `${session.id}-turn-${turn}`,
    sessionId: session.id,
    createdAt: new Date(
      Date.parse(SYNTHETIC_HEALTH_END_AT) + turn * 120_000,
    ).toISOString(),
    question,
  };
  await storage.startRequest({ ...row, sessionVersion: session.version });
  await storage.append({
    ...row,
    providerId: APPLE_PROVIDER_ID,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    status: 'complete',
    answer,
    sources: [],
  });
}

/** One composer turn with model template choice and a streamed answer, as the
 * Conversation screen sends it. */
export async function runAppleTurn(
  services: Awaited<ReturnType<typeof appleTurnServices>>,
  scenario: AppleTurnScenario,
  index: number,
): Promise<AppleTurnOutcome> {
  const current = () => true;
  const requestId = `apple-turn-${scenario.id}-${index}`;
  const { storage } = services;
  if (scenario.liveTurn === 1)
    services.live.session = await openSession(storage, `${requestId}-session`);
  const session = scenario.liveTurn
    ? services.live.session
    : await priorSession(storage, scenario.history, `${requestId}-session`);
  let firstVisibleAt: number | undefined;
  let firstVisibleKind: AppleTurnOutcome['firstVisibleKind'];
  const observer: RagConversationObserver = {
    inputOrigin: 'composer',
    retentionRequestId: requestId,
    retentionSession: session,
    templateProposalOwner: {
      providerId: APPLE_PROVIDER_ID,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
      current,
      recheck: async () => true,
      watch: () => () => {},
    },
    modelTemplateAdmission: { current, today: null },
    onTaskStreamEvent: event => {
      if (firstVisibleAt !== undefined) return;
      if (event.type === 'initial_response' && event.text) {
        firstVisibleAt = now();
        firstVisibleKind = 'first_reply';
      } else if (
        (event.type === 'text_delta' || event.type === 'text_snapshot') &&
        event.text
      ) {
        firstVisibleAt = now();
        firstVisibleKind = 'answer';
      }
    },
  };
  takeAcceptedAnswerKind();
  const startedAt = now();
  const result = await services.sendRagMessage(
    scenario.question,
    [],
    new AbortController().signal,
    observer,
  );
  const finishedAt = now();
  // As the app does, only a validated answer becomes saved dialogue.
  if (scenario.liveTurn && session && result.status === 'answer')
    await saveExchange(
      storage,
      session,
      scenario.liveTurn,
      scenario.question,
      result.answer,
    );
  const status =
    result.status === 'failure'
      ? `failure:${'kind' in result ? result.kind : 'unknown'}`
      : result.status;
  // Without a streamed opening or answer text, a reply appears when the turn ends.
  if (firstVisibleAt === undefined && result.status !== 'failure') {
    firstVisibleAt = finishedAt;
    firstVisibleKind = 'final';
  }
  const kind = takeAcceptedAnswerKind();
  return {
    status,
    ...(result.status === 'answer' && kind && { validatedAnswerKind: kind }),
    startedAt,
    firstVisibleAt,
    firstVisibleKind,
    finishedAt,
  };
}
