import {
  conversationSummaryFits,
  createConversationSummarizer,
  prepareConversationContext,
  type ConversationPromptContext,
} from '@orot/agent-runtime';
import type { PromptPrefixEntry } from '../../storage/conversationPromptTurns';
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
import type { remoteDialogueOwner } from './remoteDialogueOwner';
import {
  admittedDialogueStore,
  type AdmittedDialogue,
} from './admittedDialogueStore';
import { nativeHistoryPorts } from './onDeviceNativeHistory';

type Input = Parameters<typeof loadFreshConversationDialogue>[0];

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
    /** The dialogue this request already read; nothing is read again. */
    admitted?: AdmittedDialogue;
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
    sizing?.measured,
  );
  // The selected model's own count sizes a small window where it has one;
  // otherwise the shared estimate decides.
  const native = local && nativeHistoryPorts(execution.provider, local);
  let snapshot: AdmittedDialogue | undefined;
  const own =
    sizing?.admitted && admittedDialogueStore(storage, sizing.admitted);
  const summarize = createConversationSummarizer({
    ...execution,
    ...(local ? { bound: local.bound } : {}),
    provider: guardConversationHistoryProvider(
      execution.provider,
      () => !signal.aborted && owner.isCurrent(),
    ),
  });
  const ports = createConversationContextPorts({
    storage: own?.storage ?? storage,
    session,
    routeKey: owner.routeKey,
    generation: sizing?.admitted?.generation,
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
    observeRead(dialogue) {
      // Never reinstate a retained identity rejected by the question check,
      // even when its committed text is already inside a saved summary.
      const excluded = previous.excludedTurnIds;
      const rejected = (entries: readonly PromptPrefixEntry[] = []) =>
        !!excluded && entries.some(entry => excluded.has(entry.id));
      const { reusable, ...read } = dialogue;
      if (rejected(read.covered?.prefix) || rejected(read.turns))
        throw new ConversationHistoryFailure('history_turn_unavailable');
      snapshot = rejected(reusable?.prefix) ? read : dialogue;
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
      const count =
        (snapshot as AdmittedDialogue | undefined)?.covered?.prefix.length ?? 0;
      if (count <= covered) break;
      covered = count;
      result = await prepareConversationContext(ports, signal);
      attempted ||=
        result.status !== 'unavailable' && result.summaryRequests > 0;
    }
  }
  // A first summary is kept even when this answer cannot use it yet: a later
  // request goes on from it. An earlier summary gives way only to one in use.
  const replaces = result.status === 'ready' && !!result.context.summary;
  if (
    result.status !== 'unavailable' &&
    (replaces || !previous.priorDialogueSummary) &&
    owner.isCurrent()
  )
    await own?.commit(signal);
  const read = snapshot as AdmittedDialogue | undefined;
  const admitted = conversationContextHistory(result);
  if (!read || !admitted || !owner.isCurrent() || signal.aborted)
    throw new ConversationHistoryFailure(
      signal.aborted ? 'history_cancelled' : 'history_session_changed',
    );
  const { priorDialogueSummary, priorTurns } = admitted;
  const { generation } = read;
  const covered = priorDialogueSummary ? read.covered : undefined;
  const turns = read.turns.slice(read.turns.length - priorTurns.length);
  const cut =
    sizing?.admitted?.cut === true ||
    turns.length < read.turns.length ||
    (!!read.covered && !covered);
  return {
    ...projectPromptTurns(input, turns),
    historicalDialogueParents: parentsOf([
      ...(covered?.prefix ?? []),
      ...turns,
    ]),
    priorDialogueSummary,
    ...(sizing?.fits && (attempted || !!read.covered)
      ? { measuredSummaryEvidence: true as const }
      : {}),
    remoteDialogue: { generation, covered: covered?.prefix.length ?? 0 },
    admittedDialogue: {
      generation,
      turns,
      ...(covered ? { covered } : {}),
      ...(cut ? { cut } : { reusable: read.reusable }),
    },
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
  };
}
