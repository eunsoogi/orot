import {
  isVoiceCallPromptId,
  type VoiceCallPromptTurn,
} from '../../storage/voiceCallPromptTurns';
import type { HistoricalDialogueParent } from '../../storage/protectedPromptHistory';
import { ConversationHistoryFailure } from './conversationHistoryFailure';
import {
  loadConversationHistory,
  prepareConversationHistory,
} from './conversationHistorySources';
import { providerHistoryMessage } from '../../ragConversation/conversationHistoryPayload';

type Input = Parameters<typeof loadConversationHistory>[0] & {
  /** Call-end markers of this conversation shown with saved captions. */
  readonly retainedVoiceCallIds?: readonly string[];
};
type DialogueTurn = HistoricalDialogueParent &
  Pick<VoiceCallPromptTurn, 'question' | 'answer'> & {
    readonly transcriptPart?: true;
  };
type LegacyHistory = Awaited<ReturnType<typeof loadConversationHistory>>;
export type FreshConversationHistory = LegacyHistory & {
  priorDialogueSummary?: string;
  /** Actual summary attempt or current verified prefix; host-only. */
  measuredSummaryEvidence?: true;
  excludedTurnIds?: ReadonlySet<string>;
  /** Turns were left out because no model may read them any more. */
  closedTurnsOmitted?: true;
  /** Whether the screen says that dialogue was left out. Unset: as `omitted`. */
  noticeOmitted?: boolean;
  noticedExclusions?: boolean;
  remoteDialogue?: import('./remoteDialogueGuard').RemoteDialogueProof;
  historicalDialogueParents?: readonly HistoricalDialogueParent[];
  /** Host-only originals; redaction changes disqualify a source from this tool. */
  protectedAuthoredSources?: readonly (HistoricalDialogueParent & {
    question: string;
  })[];
  dialogueOwnerIsCurrent?: () => Promise<boolean>;
  /** The block with earlier sessions, read again for each request. */
  sessionContext?: () => Promise<string | undefined>;
};

/** The summary run option, and whether the context workflow admitted this
 * dialogue under the route's history budget (it then carries a dialogue
 * proof), so later serializers must not trim it again. */
export function admittedDialogueSummary(history: FreshConversationHistory) {
  return {
    priorDialogueSummary: history.priorDialogueSummary,
    ...(history.remoteDialogue ? { priorDialogueBudgeted: true } : {}),
  };
}

/** Add the block with earlier sessions to the workflow that answers. */
export const withSessionContext = <T extends object>(
  workflow: T,
  { sessionContext }: FreshConversationHistory,
) => (sessionContext ? { ...workflow, sessionContext } : workflow);

/** Old committed text is dialogue, not an evidence registration. The current
 * request still validates its own inputs as they are actually selected. */
export async function loadFreshConversationDialogue(
  input: Input,
  recoverImplicitHistory: boolean,
  /** The route's history budget. Used only where no context workflow runs. */
  fits: (turns: readonly DialogueTurn[]) => boolean = () => true,
): Promise<FreshConversationHistory | undefined> {
  const session = input.session;
  const open = input.data.openConversationArtifactStorage;
  if (!session || !open) return undefined;
  const storage = await open();
  // Older adapters cannot grant the new path. Their original protected
  // evidence-aware reader remains the safe fallback.
  if (
    typeof storage.readProtectedPromptHistory !== 'function' ||
    typeof storage.protectedPromptHistoryIsCurrent !== 'function'
  )
    return undefined;
  if (input.signal.aborted)
    throw new ConversationHistoryFailure('history_cancelled');
  // The screen still shows, and names, turns from before this app session.
  const shown = [
    ...(input.retainedHistory ?? []).map(({ id }) => id),
    ...(input.retainedVoiceCallIds ?? []),
  ];
  const before = shown.length
    ? await storage.turnsBeforeSession?.(session.id, shown)
    : undefined;
  const expected = (input.retainedHistory ?? []).filter(
    ({ id }) => !before?.has(id),
  );
  const calls = input.retainedVoiceCallIds?.filter(id => !before?.has(id));
  const args = [
    session.id,
    session.version,
    // Without named turns the implicit window already covers saved calls.
    expected.length || !recoverImplicitHistory
      ? [...expected.map(turn => turn.id), ...(calls ?? [])]
      : [],
    input.signal,
    recoverImplicitHistory,
  ] as const;
  const window =
    typeof storage.readProtectedPromptHistoryWindow === 'function'
      ? await storage.readProtectedPromptHistoryWindow(...args)
      : undefined;
  const selected =
    window === undefined
      ? await storage.readProtectedPromptHistory(...args)
      : window?.turns;
  if (!selected)
    throw new ConversationHistoryFailure(
      input.signal.aborted ? 'history_cancelled' : 'history_session_changed',
    );
  // Keep exact prior question matching and output order without repeated scans.
  const selectedQuestions = new Map<string, Set<string>>();
  for (const { id, question } of selected) {
    let questions = selectedQuestions.get(id);
    if (!questions) selectedQuestions.set(id, (questions = new Set()));
    questions.add(question);
  }
  const omit = expected.filter(
    ({ id, question }) => !selectedQuestions.get(id)?.has(question),
  );
  const closed = recoverImplicitHistory && window?.hasClosedTurns === true;
  // The request says that closed turns are left out. The person is told only
  // what was told before models stopped reading them (#4624, decision 17).
  const quiet = new Map(
    window?.quietlyClosed?.map(({ id, question }) => [id, question]),
  );
  const noticed = omit.filter(({ id, question }) => quiet.get(id) !== question);
  const omittedIds = new Set(omit.map(({ id }) => id));
  const admitted = selected.filter(({ id }) => !omittedIds.has(id));
  const turns = withinTranscriptBudget(admitted, fits);
  const projected = projectPromptTurns(input, turns);
  return {
    ...projected,
    omitted:
      omit.length > 0 ||
      closed ||
      turns.length < admitted.length ||
      window?.hasOlderEligibleTurns === true,
    noticeOmitted:
      noticed.length > 0 ||
      turns.length < admitted.length ||
      (window?.hasOlderShownTurns ?? window?.hasOlderEligibleTurns) === true,
    noticedExclusions: noticed.length > 0,
    excludedQuestions: omit.map(turn => turn.question),
    ...(closed ? { closedTurnsOmitted: true as const } : {}),
    ...(omittedIds.size ? { excludedTurnIds: omittedIds } : {}),
    dialogueOwnerIsCurrent: () =>
      storage.protectedPromptHistoryIsCurrent(
        session.id,
        session.version,
        projected.historicalDialogueParents,
        input.signal,
      ),
  };
}

/** Leave out the oldest call parts until the dialogue fits its budget. Typed
 * turns keep the existing rule for this path and are never removed here. */
function withinTranscriptBudget(
  turns: readonly DialogueTurn[],
  fits: (turns: readonly DialogueTurn[]) => boolean,
) {
  let kept = turns;
  while (!fits(kept)) {
    const oldest = kept.findIndex(turn => turn.transcriptPart);
    if (oldest < 0) break;
    kept = kept.filter((_, index) => index !== oldest);
  }
  return kept;
}

/** Project only committed verbatim turns. Keep source identities local. */
export function projectPromptTurns(
  input: Pick<Input, 'registry'>,
  turns: readonly (HistoricalDialogueParent & {
    question: string;
    answer: string;
  })[],
) {
  const parents = turns.map(({ id, createdAt }) => ({ id, createdAt }));
  const priorTurns = turns.map(({ question, answer }) => ({
    question: input.registry.redactText(question),
    answer: input.registry.redactText(answer),
  }));
  // A saved call is dialogue only. It is never a user message, a user report
  // or an authored statement that could be remembered or saved.
  const typed = turns.filter(({ id }) => !isVoiceCallPromptId(id));
  const messages = typed.flatMap(turn => [
    providerHistoryMessage({ role: 'user', content: turn.question }),
    providerHistoryMessage({ role: 'assistant', content: '' }),
  ]);
  return {
    ...prepareConversationHistory(messages, input.registry),
    references: [],
    sources: [],
    historicalDialogueParents: parents,
    protectedAuthoredSources: turns.flatMap(
      ({ id, createdAt, question }, index) =>
        !isVoiceCallPromptId(id) && question === priorTurns[index]?.question
          ? [{ id, createdAt, question }]
          : [],
    ),
    priorTurns,
  };
}

export function historyHasDurableContext(history: FreshConversationHistory) {
  return Boolean(
    history.references.length || history.historicalDialogueParents?.length,
  );
}

/** Pass the app-owned historical dialogue separately from live evidence. */
export function conversationRetentionHistoryOptions(
  history: FreshConversationHistory,
) {
  return {
    priorDialogue: history.priorTurns,
    historicalDialogueParents: history.historicalDialogueParents,
    priorUserReports: history.reports,
    ...(history.omitted ? { priorDialogueOmitted: true as const } : {}),
  };
}
