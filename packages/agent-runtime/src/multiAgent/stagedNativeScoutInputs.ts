import type { LanguageModelResponse } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { closedNativeScoutChoice } from './closedNativeScout';
import { executionLimit } from './executionLimits';
import { canonicalJson, parseJsonOutput, utf8ByteLength } from './protocol';
import type { WorkflowState } from './state';

/** Report completed source categories to the scout without exposing record identity. */
export function completedStagedSourceKinds(input: TaskResponderInput) {
  return [
    ...new Set(
      input.evidence.coverage
        .filter(
          (row) =>
            row.returnedCount > 0 &&
            !row.unavailable &&
            !row.truncated &&
            !row.gaps.length &&
            input.evidence.items.some((item) => item.sourceKind === row.sourceKind),
        )
        .map((row) => row.sourceKind),
    ),
  ].sort();
}
/** Decode only the admitted closed scout shape; a provider failure cannot enter this boundary. */
export async function readStagedScoutChoice(
  response: LanguageModelResponse,
  state: WorkflowState,
  closedFinalization?: boolean,
) {
  if (
    response.finishReason !== 'complete' ||
    response.toolCalls.length ||
    utf8ByteLength(canonicalJson(response)) > executionLimit(state.budget, 'maxPayloadBytes')
  )
    return undefined;
  try {
    const value = await parseJsonOutput(response);
    if (closedFinalization !== undefined) return closedNativeScoutChoice(value, closedFinalization);
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).length !== 1
    )
      return undefined;
    if ('tool' in value && typeof value.tool === 'string') return { tool: value.tool };
    if (
      'decision' in value &&
      (value.decision === 'ready_to_finalize' || value.decision === 'needs_another_read')
    )
      return { decision: value.decision };
  } catch {
    // Neither prose nor an unknown wire can authorize a read.
  }
}

/** An unreadable choice selects no read. It cannot discard checked evidence:
 * the validated final writer still decides whether that supports a result. */
export function unreadableScoutChoice(
  hasEvidence: boolean,
): { readonly decision: 'ready_to_finalize'; readonly tool?: undefined } | undefined {
  return hasEvidence ? { decision: 'ready_to_finalize' } : undefined;
}
