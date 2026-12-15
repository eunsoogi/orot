import type { HistoricalDialogueParent } from '../../storage/protectedPromptHistory';
import { ConversationHistoryFailure } from './conversationHistoryFailure';
import {
  loadConversationHistory,
  prepareConversationHistory,
} from './conversationHistorySources';
import { providerHistoryMessage } from '../../ragConversation/conversationHistoryPayload';

type Input = Parameters<typeof loadConversationHistory>[0];
type LegacyHistory = Awaited<ReturnType<typeof loadConversationHistory>>;
export type FreshConversationHistory = LegacyHistory & {
  priorDialogueSummary?: string;
  excludedTurnIds?: ReadonlySet<string>;
  remoteDialogue?: import('./remoteDialogueGuard').RemoteDialogueProof;
  historicalDialogueParents?: readonly HistoricalDialogueParent[];
  /** Host-only originals; redaction changes disqualify a source from this tool. */
  protectedAuthoredSources?: readonly (HistoricalDialogueParent & {
    question: string;
  })[];
  dialogueOwnerIsCurrent?: () => Promise<boolean>;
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

/** Old committed text is dialogue, not an evidence registration. The current
 * request still validates its own inputs as they are actually selected. */
export async function loadFreshConversationDialogue(
  input: Input,
  recoverImplicitHistory: boolean,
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
  const expected = input.retainedHistory ?? [];
  const args = [
    session.id,
    session.version,
    expected.map(turn => turn.id),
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
  const omittedIds = new Set(omit.map(({ id }) => id));
  const turns = selected.filter(({ id }) => !omittedIds.has(id));
  const projected = projectPromptTurns(input, turns);
  return {
    ...projected,
    omitted: omit.length > 0 || window?.hasOlderEligibleTurns === true,
    excludedQuestions: omit.map(turn => turn.question),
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

/** Project only committed verbatim turns. Keep source identities local. */
export function projectPromptTurns(
  input: Input,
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
  const messages = turns.flatMap(turn => [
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
        question === priorTurns[index]?.question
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
