import { MIN_VERBATIM_TAIL_TURNS } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import type { MeasuredHistoryOwner } from '../aiFeatures/integration/measuredConversationHistory';
import type { FreshConversationHistory } from '../aiFeatures/integration/freshConversationDialogue';
import type { RagConversationRunOptions } from './service';
import { conversationWorkflowContext } from './conversationWorkflowContext';
import { splitConversationTurn } from './conversationRequestHistory';
import { boundedProviderHistory } from './conversationHistoryPayload';
import { isObject } from './taskHistory';

/** Existing dialogue projection with the immutable invocation's other fields. */
export function measuredDialogueContext(
  original: JsonValue | undefined,
  history: FreshConversationHistory,
): JsonValue {
  const context = isObject(original) ? { ...original } : {};
  Reflect.deleteProperty(context, 'priorDialogue');
  Reflect.deleteProperty(context, 'priorDialogueSummary');
  Reflect.deleteProperty(context, 'priorDialogueOmitted');
  Reflect.deleteProperty(context, 'priorDialogueBudgeted');
  return {
    ...context,
    history: boundedProviderHistory(history.messages),
    ...(history.priorTurns.length ? { priorDialogue: history.priorTurns } : {}),
    ...(history.priorDialogueSummary !== undefined
      ? { priorDialogueSummary: history.priorDialogueSummary }
      : {}),
    ...(history.omitted ? { priorDialogueOmitted: true } : {}),
    ...(history.remoteDialogue ? { priorDialogueBudgeted: true } : {}),
  } as unknown as JsonValue;
}

export function measuredContextOwner(
  original: JsonValue | undefined,
  owner: MeasuredHistoryOwner,
  selectedOnRestore = false,
) {
  const initial = owner.current();
  const context = (history: FreshConversationHistory) =>
    measuredDialogueContext(original, history);
  return {
    historyEnvelope(content: string) {
      try {
        const split = splitConversationTurn(content);
        // Single-envelope task forms are accepted only when the existing
        // shipping history splitter proves their non-history turn.
        return split.history ? split.turn : undefined;
      } catch {
        return undefined;
      }
    },
    currentContext: () =>
      selectedOnRestore || owner.current() !== initial
        ? context(owner.current())
        : original,
    withinTurnRoom: owner.withinTurnRoom,
    // The latest turns always stay whole.
    compactible: () =>
      owner.current().priorTurns.length > MIN_VERBATIM_TAIL_TURNS,
    async minimum() {
      const history = await owner.minimum();
      return history && context(history);
    },
    async prepare(
      room: number,
      fits: (candidate: JsonValue) => Promise<boolean>,
      allowOmitted?: true,
    ) {
      const candidate = await owner.prepare(
        room,
        history => fits(context(history)),
        allowOmitted,
      );
      return (
        candidate && {
          context: context(candidate.history),
          accept: candidate.accept,
        }
      );
    },
  };
}

export function measuredConversationContext(
  options: RagConversationRunOptions,
  owner: MeasuredHistoryOwner,
) {
  return measuredContextOwner(conversationWorkflowContext(options), owner);
}
