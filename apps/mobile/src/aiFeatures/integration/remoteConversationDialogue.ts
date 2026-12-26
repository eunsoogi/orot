import {
  conversationSummaryFits,
  createConversationSummarizer,
  prepareConversationContext,
} from '@orot/agent-runtime';
import type {
  EligiblePromptTurn,
  PromptPrefixEntry,
} from '../../storage/conversationPromptTurns';
import { createConversationContextPorts } from './conversationContextPorts';
import { conversationContextHistory } from './conversationContextHistory';
import { guardConversationHistoryProvider } from './conversationHistoryProviderGuard';
import { ConversationHistoryFailure } from './conversationHistoryFailure';
import {
  loadFreshConversationDialogue,
  projectPromptTurns,
  type FreshConversationHistory,
} from './freshConversationDialogue';
import {
  fitsRemoteConversationHistory,
  onDeviceConversationHistory,
  remoteConversationHistoryBudget,
} from './remoteConversationBudget';
import {
  remoteDialogueGuard,
  type remoteDialogueOwner,
  remoteDialogueProof,
} from './remoteDialogueGuard';
import { onDeviceNativeHistoryPorts } from './onDeviceNativeHistory';

type Input = Parameters<typeof loadFreshConversationDialogue>[0];
type Snapshot = {
  generation: string;
  turns: readonly EligiblePromptTurn[];
  prefix: readonly PromptPrefixEntry[];
  summary?: string;
};

function parentsOf(entries: readonly PromptPrefixEntry[]) {
  return entries.map(({ id, createdAt }) => ({ id, createdAt }));
}

/** Only the active protected session supplies model history. Visible rows,
 * the local archive and its source identities never enter a summary call. */
export async function remoteConversationDialogue(
  input: Input,
  previous: FreshConversationHistory,
  selected: Parameters<typeof remoteDialogueOwner>[0],
  execution: Parameters<typeof createConversationSummarizer>[0],
  owner: NonNullable<Awaited<ReturnType<typeof remoteDialogueOwner>>>,
): Promise<FreshConversationHistory> {
  const { session, data, signal, registry } = input;
  const window = owner.contextWindowTokens;
  if (!session || (!selected.remoteProcessing && window === undefined))
    return previous;
  const storage = await data.openConversationArtifactStorage?.();
  if (!storage?.readPromptCheckpoint) return previous;
  if (!owner.isCurrent())
    throw new ConversationHistoryFailure('history_session_changed');
  // An on-device route summarizes with the selected local model inside its
  // own window; a remote route uses its declared or default history budget.
  const local =
    window === undefined
      ? undefined
      : onDeviceConversationHistory(
          window,
          selected.option?.nativeContextAdmission === true,
          execution.provider.capabilities.conversationTurnReserveTokens,
        );
  const limit =
    local?.budget ?? remoteConversationHistoryBudget(selected.option);
  // The selected local model's own count sizes on-device history where it
  // has one; otherwise the shared estimate decides as before.
  const native = local && onDeviceNativeHistoryPorts(execution.provider, local);
  let snapshot: Snapshot | undefined;
  const summarize = createConversationSummarizer({
    ...execution,
    ...(local ? { bound: local.bound } : {}),
    provider: guardConversationHistoryProvider(execution.provider, async () => {
      if (!snapshot) return false;
      const { generation, prefix, turns, summary } = snapshot;
      return remoteDialogueGuard(
        storage,
        session,
        owner,
        remoteDialogueProof(generation, prefix, turns),
        parentsOf([...prefix, ...turns]),
        summary,
      )(signal);
    }),
  });
  const result = await prepareConversationContext(
    createConversationContextPorts({
      storage,
      session,
      routeKey: owner.routeKey,
      fits:
        native?.fits ??
        (context => fitsRemoteConversationHistory(context, limit)),
      ...(native ??
        (local
          ? {
              fitsSummary: batch => conversationSummaryFits(batch, local.bound),
              summaryRoom: local.summaryRoom,
            }
          : {})),
      redactText: value => registry.redactText(value),
      observeRead(generation, turns, prefix = [], summary) {
        // Never reinstate a retained identity rejected by the question check,
        // even when its committed text is already inside a saved summary.
        const excluded = previous.excludedTurnIds;
        if (
          excluded &&
          (prefix.some(entry => excluded.has(entry.id)) ||
            turns.some(turn => excluded.has(turn.id)))
        )
          throw new ConversationHistoryFailure('history_sources_stale');
        snapshot = { generation, turns, prefix, summary };
      },
      async summarize(context, current) {
        const response = await summarize(context, current);
        return owner.isCurrent() ? response : { status: 'cancelled' };
      },
    }),
    signal,
  );
  const read = snapshot as Snapshot | undefined;
  const admitted = conversationContextHistory(result);
  if (!read || !admitted || !owner.isCurrent() || signal.aborted)
    throw new ConversationHistoryFailure(
      signal.aborted ? 'history_cancelled' : 'history_session_changed',
    );
  const { priorDialogueSummary, priorTurns } = admitted;
  const prefix = priorDialogueSummary ? read.prefix : [];
  const turns = read.turns.slice(read.turns.length - priorTurns.length);
  const parents = parentsOf([...prefix, ...turns]);
  const proof = remoteDialogueProof(read.generation, prefix, turns);
  const current = remoteDialogueGuard(
    storage,
    session,
    owner,
    proof,
    parents,
    priorDialogueSummary,
  );
  return {
    ...projectPromptTurns(input, turns),
    historicalDialogueParents: parents,
    priorDialogueSummary,
    remoteDialogue: proof,
    omitted:
      admitted.omitted ||
      previous.excludedQuestions.length > 0 ||
      previous.closedTurnsOmitted === true,
    noticeOmitted:
      admitted.omitted ||
      (previous.noticedExclusions ?? previous.excludedQuestions.length > 0),
    excludedQuestions: previous.excludedQuestions,
    dialogueOwnerIsCurrent: () => current(signal),
  };
}
