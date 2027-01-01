import {
  conversationSummaryFits,
  createConversationSummarizer,
  prepareConversationContext,
  type ConversationPromptContext,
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
  conversationHistorySizes,
  fitsRemoteConversationHistory,
} from './remoteConversationBudget';
import {
  remoteDialogueGuard,
  type remoteDialogueOwner,
  remoteDialogueProof,
} from './remoteDialogueGuard';
import { prospectiveDialogueCheckpoint } from './prospectiveDialogueCheckpoint';
import { nativeHistoryPorts } from './onDeviceNativeHistory';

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
  /** What the block with earlier sessions takes from the history budget. */
  reserved = 0,
  sizing?: {
    defer?: true;
    measured?: {
      budget: number;
      window: number;
      summaryRoom: number;
      nativeCount: boolean;
    };
    pinned?: {
      generation: string;
      parents: readonly PromptPrefixEntry[];
    };
    fits?: (history: ConversationPromptContext) => Promise<boolean>;
  },
): Promise<FreshConversationHistory> {
  const { session, data, signal, registry } = input;
  if (!session) return previous;
  const storage = await data.openConversationArtifactStorage?.();
  if (!storage?.readPromptCheckpoint) return previous;
  if (!owner.isCurrent())
    throw new ConversationHistoryFailure('history_session_changed');
  const { budget: limit, bounded: local } = conversationHistorySizes(
    selected.option ?? {},
    reserved,
    execution.provider.capabilities.conversationTurnReserveTokens,
    sizing?.measured,
  );
  // The selected model's own count sizes a small window where it has one;
  // otherwise the shared estimate decides.
  const native = local && nativeHistoryPorts(execution.provider, local);
  let snapshot: Snapshot | undefined;
  let admittedSnapshot: Snapshot | undefined;
  const prospective =
    sizing?.fits && previous.priorDialogueSummary && previous.remoteDialogue
      ? prospectiveDialogueCheckpoint(storage, {
          covered: previous.remoteDialogue.covered,
          summary: previous.priorDialogueSummary,
        })
      : undefined;
  const summarize = createConversationSummarizer({
    ...execution,
    ...(local ? { bound: local.bound } : {}),
    provider: guardConversationHistoryProvider(execution.provider, async () => {
      const guarded = prospective ? admittedSnapshot : snapshot;
      if (!guarded) return false;
      const { generation, prefix, turns, summary } = guarded;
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
  const ports = createConversationContextPorts({
    storage: prospective?.storage ?? storage,
    session,
    routeKey: owner.routeKey,
    pinned: sizing?.pinned,
    fullSession: sizing?.defer,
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
    ...(sizing?.defer ? { fits: () => true } : {}),
    ...(sizing?.fits ? { fits: sizing.fits } : {}),
    ...(sizing?.measured
      ? {
          summaryRoom: () => ({
            room: sizing.measured!.summaryRoom,
            summaryTokens: sizing.measured!.summaryRoom,
          }),
        }
      : {}),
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
      admittedSnapshot ??= snapshot;
    },
    async summarize(context, current) {
      const response = await summarize(context, current);
      return owner.isCurrent() ? response : { status: 'cancelled' };
    },
  });
  let result = await prepareConversationContext(ports, signal);
  let attempted = result.status !== 'unavailable' && result.summaryRequests > 0;
  // A measured answer may not send a partial summary and omit unchecked older
  // dialogue. Continue the existing protected one-prefix workflow only while
  // a newly committed prefix demonstrably advances. No fixed step limit.
  if (sizing?.fits) {
    let covered = 0;
    while (
      !signal.aborted &&
      result.status === 'fallback' &&
      result.reason === 'catching_up'
    ) {
      const count = (snapshot as Snapshot | undefined)?.prefix.length ?? 0;
      if (count <= covered) break;
      covered = count;
      result = await prepareConversationContext(ports, signal);
      attempted ||=
        result.status !== 'unavailable' && result.summaryRequests > 0;
    }
  }
  if (prospective && result.status === 'ready' && result.context.summary) {
    if (!(await previous.dialogueOwnerIsCurrent?.()) || !owner.isCurrent())
      throw new ConversationHistoryFailure('history_sources_stale');
    const publication = await prospective.commit(signal);
    if (publication !== 'published')
      throw new ConversationHistoryFailure(
        signal.aborted ? 'history_cancelled' : 'history_sources_stale',
      );
  }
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
    ...(sizing?.fits &&
    (attempted || (read.prefix.length > 0 && !!read.summary))
      ? { measuredSummaryEvidence: true as const }
      : {}),
    remoteDialogue: proof,
    omitted:
      admitted.omitted ||
      (sizing?.fits !== undefined && previous.omitted) ||
      previous.excludedQuestions.length > 0 ||
      previous.closedTurnsOmitted === true,
    noticeOmitted:
      admitted.omitted ||
      (sizing?.fits !== undefined && previous.noticeOmitted === true) ||
      (previous.noticedExclusions ?? previous.excludedQuestions.length > 0),
    excludedQuestions: previous.excludedQuestions,
    dialogueOwnerIsCurrent: () => current(signal),
  };
}
