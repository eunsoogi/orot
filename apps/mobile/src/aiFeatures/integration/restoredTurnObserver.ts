import { liveContextWitness } from '../../providers/liveConversation';
import type { SqlDatabase } from '@orot/storage';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { archivedConversationAnswerTarget } from '../../ragConversation/archivedConversationAnswerTarget';
import { createComposerOverviewPossibilityReceipt } from '../../ragConversation/composerOverviewPossibilityReceipt';
import { createComposerPreparedVisitReceipt } from '../../ragConversation/composerPreparedVisitReceipt';
import { createEmptyConversation } from '../../ragConversation/conversationEmptySession';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { prependSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import { completedMemorySource } from '../../ragConversation/ordinaryConversationCompletionSource';
import {
  beginOrdinaryConversationMemoryTask,
  type OrdinaryConversationMemoryPort,
} from '../../ragConversation/ordinaryConversationMemoryTask';
import { ordinaryMemoryTurn } from '../../ragConversation/ordinaryMemoryTurn';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import { conversationSavedHistoryDisplayOption } from './conversationSavedHistoryDisplayOption';
import type { AiFeatureLocalData } from './localData';
import { readTurnOrigin } from './savedTurnOrigin';

type Input = {
  readonly descriptor: ConversationColdResumeDescriptor;
  readonly data: AiFeatureLocalData;
  readonly signal: AbortSignal;
};

/** Gives a continued question what the sent one had: who asked it, and the
 * answer that was shown right above it. Nothing here approves or saves. */
export async function restoredTurnObserver(
  input: Input & { readonly observer: RagConversationObserver },
): Promise<RagConversationObserver> {
  const { descriptor, data, signal, observer } = input;
  const { sessionId, sessionVersion, requestId } = descriptor.manifest;
  const origin = readTurnOrigin(descriptor, data);
  const lease = () => ({ id: sessionId, version: sessionVersion });
  const owner = observer.templateProposalOwner;
  const current = () =>
    !signal.aborted && (owner?.sameOwner?.() ?? owner?.current() ?? true);
  // No screen of the ended app is left, so no draft on it can be read.
  const screen = { original: [], messages: () => [], lease, current };
  const { actions } = descriptor.reconstruction.invocation as {
    actions?: readonly { readonly id: string }[];
  };
  return {
    ...observer,
    ...origin,
    possibilityReceipt: createComposerOverviewPossibilityReceipt(screen),
    preparedVisitReceipt: createComposerPreparedVisitReceipt({
      ...screen,
      mountedSession: -1,
    }),
    archivedAnswerMemoryTarget:
      !observer.retentionRequestCreatedAt ||
      !actions?.some(({ id }) => id === conversationToolIds.answer)
        ? null
        : await answerBefore({
            data,
            lease,
            current,
            requestId,
            createdAt: observer.retentionRequestCreatedAt,
            signal,
          }),
  };
}

async function answerBefore(input: {
  data: AiFeatureLocalData;
  lease: () => { id: string; version: number };
  current: () => boolean;
  requestId: string;
  createdAt: string;
  signal: AbortSignal;
}) {
  const open = input.data.openConversationArtifactStorage;
  if (!open) return null;
  const { id, version } = input.lease();
  const { rows } = await conversationSavedHistoryDisplayOption(open)(
    id,
    version,
    input.signal,
    {
      createdAt: input.createdAt,
      id: input.requestId,
      kind: 'turn',
      version,
    },
  );
  let next = 0;
  const session = {
    ...createEmptyConversation(-1),
    savedHistoryDisplay: prependSavedHistoryDisplay(rows, [], () => --next),
  };
  return archivedConversationAnswerTarget({
    session,
    find: () => session,
    lease: input.lease,
    current: input.current,
    sameOwner: input.current,
  });
}

/** What a tap would supply, to see whether the question could go on. It holds
 * no owner and no approval, so it can never send or save anything. */
export async function offeredTurnObserver(
  input: Input & {
    readonly database: SqlDatabase;
    readonly memory?: OrdinaryConversationMemoryPort;
  },
): Promise<RagConversationObserver> {
  const { descriptor, data, signal } = input;
  const { requestId, sessionId, sessionVersion, providerId, modelId } =
    descriptor.manifest;
  const { rows } = await input.database.execute(
    'SELECT created_at FROM conversation_requests WHERE id = ?',
    [requestId],
  );
  const createdAt = String(rows[0]?.created_at);
  const { inputOrigin, spokenRequest } = readTurnOrigin(descriptor, data);
  const model = { providerId, modelId };
  const none = async () => {};
  const retained = { onRetentionCandidate: none };
  const task =
    (inputOrigin === 'composer' || spokenRequest) && input.memory
      ? beginOrdinaryConversationMemoryTask(
          input.memory,
          descriptor.request,
          signal,
        )
      : undefined;
  return {
    ...ordinaryMemoryTurn(task)(
      {
        ordinaryMemorySource: () =>
          completedMemorySource(
            { sessionId, sessionVersion, turnId: requestId, createdAt },
            descriptor.request,
          ),
      },
      retained,
    ),
    retentionRequestId: requestId,
    retentionSession: { id: sessionId, version: sessionVersion },
    liveContextCurrent: liveContextWitness(),
    retentionRequestCreatedAt: createdAt,
    conversationScope: `offer:${requestId}`,
    confirmHistorySave: async () => false,
    expectedConversationModel: model,
    // Without the app's own bridge a tap has no owner for a save either.
    ...(conversationExecutionNative()?.bridgeAvailable
      ? {
          templateProposalOwner: {
            ...model,
            current: () => !signal.aborted,
            recheck: async () => !signal.aborted,
            watch: () => () => {},
          },
        }
      : {}),
    onWorkflowPauseController: () => {},
  };
}
