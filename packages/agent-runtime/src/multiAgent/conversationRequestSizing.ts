import type { LanguageModelRequest } from '@orot/model-runtime';
import { ANALYSIS_RESPONSE_RESERVE } from './analysisContextBudget';
import { NATIVE_ENVELOPE_RESERVE } from './nativeContextTokens';

type RequestSizingInput = {
  readonly request: LanguageModelRequest;
  /** The selected model's own declared context window, not an app limit. */
  readonly window: number | undefined;
  readonly count: (request: LanguageModelRequest) => Promise<number | undefined>;
  readonly compaction?: {
    /** False when history takes room that the adapter declared for one turn. */
    withinTurnRoom?(): Promise<boolean | undefined>;
    /** Same request with only the original verbatim tail, no summary. The
     * history owner builds this lower bound without changing protected state. */
    minimum(): Promise<LanguageModelRequest | undefined>;
    /** Stage a compacted candidate, without committing its history or notice.
     * The owner commits only if this candidate is the selected request.
     * Ordinary summary unavailability returns undefined; cancellation,
     * consent or source-owner loss remains a terminal owner error. */
    prepare(room: number): Promise<LanguageModelRequest | undefined>;
  };
  /** Supplied only when the turn already completed an admitted read. Rebuild
   * closed guidance and retain original dialogue and checked tool receipts. */
  readonly finalAnswer?: () => LanguageModelRequest;
};

export type ConversationRequestSizePlan = {
  readonly kind: 'unchanged' | 'compacted' | 'final';
  readonly request: LanguageModelRequest;
};

async function measured(input: RequestSizingInput, request: LanguageModelRequest) {
  try {
    const count = await input.count(request);
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
      ? count
      : undefined;
  } catch {
    return undefined;
  }
}

/** Advisory request planning only: preserve a fitting or unmeasurable request
 * exactly. The chosen model remains responsible for rejecting actual overflow.
 * The answer room neither sets an output maximum nor prevents model dispatch. */
export async function planConversationRequestSize(
  input: RequestSizingInput,
): Promise<ConversationRequestSizePlan> {
  const { request, window } = input;
  const unchanged = { kind: 'unchanged', request } as const;
  if (window === undefined || !Number.isSafeInteger(window) || window <= 0) return unchanged;

  const room = window - ANALYSIS_RESPONSE_RESERVE - NATIVE_ENVELOPE_RESERVE;
  const full = await measured(input, request);
  const compaction = input.compaction;
  if (full === undefined) return unchanged;
  if (full <= room && (await compaction?.withinTurnRoom?.()) !== false) return unchanged;

  if (compaction) {
    const floor = await compaction.minimum();
    const minimum = floor && (await measured(input, floor));
    // Existing history owner decides whether a real summary can use this room;
    // if even the verbatim tail cannot fit, never spend a model call summarizing.
    if (minimum !== undefined && minimum < room) {
      const compacted = await compaction.prepare(room - minimum);
      if (compacted) {
        const count = await measured(input, compacted);
        if (count !== undefined && count <= room) return { kind: 'compacted', request: compacted };
      }
    }
  }

  if (full <= room || !input.finalAnswer) return unchanged;
  // With a completed read, the existing final-answer step needs no tool list.
  // Keep every message supplied by the owner, even if the model refuses this
  // final step for size: never cut evidence or substitute an app-generated reply.
  const final = { ...input.finalAnswer() };
  Reflect.deleteProperty(final, 'tools');
  Reflect.deleteProperty(final, 'toolChoice');
  return { kind: 'final', request: final };
}
