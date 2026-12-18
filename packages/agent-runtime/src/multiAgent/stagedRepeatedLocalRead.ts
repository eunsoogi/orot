import type { JsonObject } from '@orot/model-runtime';
import { observeAuditedLocalRead } from './auditedLocalStagedCompletion';
import type { EvidenceBatch } from './contracts';
import { canonicalJson } from './protocol';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

const recent = new WeakMap<
  object,
  { readonly ordinal: number; readonly key: string; readonly repeated: boolean }
>();

export function rememberAcceptedStagedRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  input: JsonObject | undefined,
  batch: EvidenceBatch,
) {
  observeAuditedLocalRead(context, state, input, batch);
  const prove = context.options.task.proveStagedRepeatedRead;
  if (!prove) return;
  const prior = recent.get(context);
  recent.delete(context);
  const tool = context.options.tools.find((candidate) => candidate.id === state.selectedToolId);
  if (
    !input ||
    tool?.id !== 'local-health-context' ||
    tool.execution !== 'local_read_only' ||
    context.options.execution.remoteProcessing
  )
    return;
  try {
    const receipt = prove(batch);
    if (!receipt) return;
    const key = canonicalJson({ input, receipt });
    recent.set(context, {
      ordinal: state.toolCalls,
      key,
      repeated: prior?.ordinal === state.toolCalls - 1 && prior.key === key,
    });
  } catch {
    // An unverified receipt never changes the next model's choices.
  }
}

/** Call only after the authoritative current provider callback has drained. */
export function hasSettledRepeatedLocalRead<T>(context: RuntimeContext<T>, state: WorkflowState) {
  const receipt = recent.get(context);
  return (
    !context.signal.aborted &&
    receipt !== undefined &&
    receipt.ordinal === state.toolCalls &&
    receipt.repeated
  );
}
