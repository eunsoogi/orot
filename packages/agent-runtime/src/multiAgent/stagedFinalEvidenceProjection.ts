import type { LanguageModelRequest } from '@orot/model-runtime';
import { canonicalJson, utf8ByteLength } from './protocol';
import type { TaskResponderInput } from './contracts';
import { hasPreparedInitialStagedLocalRead } from './initialStagedLocalRead';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

export interface StagedFinalEvidenceProjection {
  projectRequest(request: LanguageModelRequest): LanguageModelRequest | undefined;
  canonicalizeResult(value: unknown, structuredCorrection?: boolean): unknown;
}

const live = new WeakMap<
  object,
  {
    readonly input: TaskResponderInput;
    readonly projection: StagedFinalEvidenceProjection;
    readonly identity: string;
  }
>();

const pending = new WeakMap<
  StagedFinalEvidenceProjection,
  {
    readonly owner: object;
    readonly input: TaskResponderInput;
    readonly identity: string;
  }
>();

const exactIdentity = <T,>(context: RuntimeContext<T>) => {
  const {
    operationRunId,
    providerId,
    modelId,
    recipient,
    consentScope,
    allowedScope,
    remoteProcessing,
  } = context.options.execution;
  return canonicalJson({
    operationRunId,
    providerId,
    modelId,
    recipient,
    consentScope,
    allowedScope,
    remoteProcessing,
    evidence: context.currentEvidence,
  });
};

export function stagedFinalEvidenceProjection<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  input: TaskResponderInput,
): StagedFinalEvidenceProjection | undefined {
  if (
    !context.options.task.createStagedFinalEvidenceProjection ||
    !hasPreparedInitialStagedLocalRead(context) ||
    state.toolCalls !== 0 ||
    context.signal.aborted ||
    context.options.execution.remoteProcessing ||
    context.nativeToolMessages?.length ||
    input.research?.canRequestEvidence !== false ||
    input.research.candidateTools.length ||
    context.options.actions?.length
  )
    return;
  const existing = live.get(context);
  try {
    if (existing)
      return existing.input === input && existing.identity === exactIdentity(context)
        ? existing.projection
        : undefined;
    if (canonicalJson(input.evidence) !== canonicalJson(context.currentEvidence)) return;
    const projection = context.options.task.createStagedFinalEvidenceProjection(input);
    if (projection)
      pending.set(projection, {
        owner: context,
        input,
        identity: exactIdentity(context),
      });
    return projection;
  } catch {
    // A later admitted call must not be rebound under a changed authority.
    return undefined;
  }
}

export function bindStagedFinalEvidenceProjection<T>(
  context: RuntimeContext<T>,
  input: TaskResponderInput,
  projection: StagedFinalEvidenceProjection,
): boolean {
  try {
    if (context.signal.aborted) return false;
    const identity = exactIdentity(context);
    const bound = live.get(context);
    if (bound)
      return (
        bound.projection === projection && bound.input === input && bound.identity === identity
      );
    const prepared = pending.get(projection);
    if (
      !prepared ||
      prepared.owner !== context ||
      prepared.input !== input ||
      prepared.identity !== identity
    )
      return false;
    live.set(context, { input, projection, identity });
    pending.delete(projection);
    return true;
  } catch {
    return false;
  }
}

export function hasBoundStagedFinalEvidenceProjection(context: object): boolean {
  return live.has(context);
}

export function stagedFinalEvidenceDecoder<T>(
  context: RuntimeContext<T>,
  input: TaskResponderInput,
  structuredCorrectionCap?: number,
): ((value: unknown) => unknown) | undefined {
  const existing = live.get(context);
  if (!existing) return;
  // Do not silently reinterpret a name with a newly substituted final batch.
  return (value) => {
    try {
      if (
        !context.signal.aborted &&
        existing.input === input &&
        existing.identity === exactIdentity(context)
      ) {
        const normalized = existing.projection.canonicalizeResult(
          value,
          structuredCorrectionCap !== undefined,
        );
        // The raw response is already bounded; also bound any newly lifted envelope.
        if (
          structuredCorrectionCap !== undefined &&
          normalized !== value &&
          utf8ByteLength(canonicalJson(normalized)) > structuredCorrectionCap
        )
          return;
        return normalized;
      }
    } catch {
      // The existing protocol rejects unverified candidates.
    }
  };
}
