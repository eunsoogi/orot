import type { LanguageModelResponse } from '@orot/model-runtime';
import type { EvidenceSourceKind } from './evidenceContracts';
import { completeState, stop, type RuntimeContext } from './runtimeContext';

type NativeToolDenial =
  | 'reply_shape'
  | 'ambiguous_calls'
  | 'missing_identity'
  | 'not_available'
  | 'arguments_rejected'
  | 'source_denied'
  | 'identity_reused'
  | 'message_invalid';

export type NativeToolDenialObserver = (outcome: NativeToolDenial) => void;

/** Observe only an already-denied branch, without returning any provider fields. */
export function reportNativeToolDenial<T>(context: RuntimeContext<T>, outcome: NativeToolDenial) {
  if (context.signal.aborted) return;
  try {
    context.options.onNativeToolDenial?.(outcome);
  } catch {
    // The optional diagnostic cannot replace the original rejection.
  }
}

/** Use the original rejection precedence. Never run the parser or scope guard a second time. */
export function rejectNativeToolSelection<T>(
  context: RuntimeContext<T>,
  response: LanguageModelResponse,
  tool: { readonly id: string; readonly sourceKind?: EvidenceSourceKind } | undefined,
  requiredKind: EvidenceSourceKind | undefined,
  { ambiguous, parsed }: { readonly ambiguous: boolean; readonly parsed: boolean },
) {
  try {
    if (context.options.onNativeToolDenial)
      reportNativeToolDenial(
        context,
        !context.options.provider.capabilities.toolCalling || response.finishReason !== 'tool_calls'
          ? 'reply_shape'
          : ambiguous
            ? 'ambiguous_calls'
            : !response.toolCalls[0]?.id
              ? 'missing_identity'
              : !tool
                ? 'not_available'
                : requiredKind !== undefined && tool.sourceKind !== requiredKind
                  ? 'source_denied'
                  : !parsed
                    ? 'arguments_rejected'
                    : 'source_denied',
      );
  } catch {
    // Even a malformed provider object cannot change the original rejection.
  }
  stop(context, 'The model requested an invalid or unavailable tool.', 'invalid_output');
  return completeState();
}

export function rejectNativeToolHandoff<T>(
  context: RuntimeContext<T>,
  outcome: 'identity_reused' | 'message_invalid',
) {
  reportNativeToolDenial(context, outcome);
  stop(
    context,
    outcome === 'identity_reused'
      ? 'The model reused an existing tool call identity.'
      : 'The model returned an invalid tool call message.',
    'invalid_output',
  );
  return completeState();
}
