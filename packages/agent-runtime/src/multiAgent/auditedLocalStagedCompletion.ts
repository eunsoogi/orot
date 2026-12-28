import { AIMessage, ToolMessage } from '@langchain/core/messages';
import {
  resolveStagedAnalysisCapabilities,
  type JsonObject,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { EvidenceBatch, TaskResponderContract, TaskResponderInput } from './contracts';
import { referencesFromBatch } from './evidence';
import { nativeAnalysisFit, nativeContextMeter } from './nativeContextTokens';
import { canonicalJson } from './protocol';
import {
  auditedKnownReadScope,
  provesAuditedKnownReadScope,
  type AuditedOwnerPeriodProof,
} from './auditedKnownReadCoverage';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** The owning app decides whether its authenticated records support this particular task.
 * An empty incremental result never constitutes that evidence on its own. */
export interface AuditedLocalStagedCompletion {
  /** The verified, already selected local adapter; do not substitute another instance. */
  readonly provider: LanguageModelProvider;
  /** General app-owned Overview may make one bounded writing attempt before research. */
  readonly attemptFromOwnedInitialSeed?: true;
  /** The owner can regenerate a malformed citation array from admitted evidence alone. */
  readonly omitMalformedCitationEcho?: true;
  readonly hasSufficientEvidence: (input: TaskResponderInput) => boolean;
  readonly provesKnownRead: (input: {
    readonly toolId: string;
    readonly operationRunId: string;
    readonly operationKey: string;
    readonly normalizedInput: JsonObject;
    readonly batch: EvidenceBatch;
  }) => boolean | AuditedOwnerPeriodProof;
}
const policies = new WeakMap<object, AuditedLocalStagedCompletion>();

/** Bind a fresh task before the first model dispatch. Ordinary optional
 * callbacks cannot gain retirement authority after a request has started. */
export function withAuditedLocalStagedCompletion<T>(
  task: TaskResponderContract<T>,
  policy: AuditedLocalStagedCompletion,
): TaskResponderContract<T> {
  const bound = {
    ...task,
    stagedNativeAnalysis: true,
    closedNativeAnalysisScout: true,
    retireStagedNativeCallback: true,
    evidenceAwareNativeScout: true,
    preferStructuredStagedFinal: 'final_and_correction',
  } as const;
  policies.set(bound, policy);
  return bound;
}

export function auditedLocalCompletion<T>(context: RuntimeContext<T>) {
  return policies.get(context.options.task);
}

/** No checkpointed, delegated, or already restored analysis can switch to
 * this producer-ownership lane. Gate by declared capabilities and window, not location. */
export function supportsAuditedLocalCompletion<T>(context: RuntimeContext<T>) {
  const { execution, provider, tools, checkpointer, operationJournal } = context.options;
  const capabilities = resolveStagedAnalysisCapabilities(
    provider,
    execution.budget.contextWindowTokens,
  );
  const native = nativeContextMeter(provider, execution);
  return (
    auditedLocalCompletion(context)?.provider === provider &&
    !checkpointer &&
    !operationJournal &&
    execution.budget.contextWindowTokens === 8192 &&
    capabilities.declaredWindowTokens === 8192 &&
    native?.window === 8192 &&
    capabilities.structuredOutput &&
    capabilities.toolCalling &&
    capabilities.tokenCounter !== undefined &&
    capabilities.retireToolCallback &&
    tools.every((tool) => tool.execution === 'local_read_only' && !tool.additionalModelCalls)
  );
}

export function hasAuditedLocalEvidence<T>(
  context: RuntimeContext<T>,
  input: TaskResponderInput,
): boolean {
  if (
    context.signal.aborted ||
    context.timedOut() ||
    !input.evidence.items.length ||
    !input.evidence.coverage.some(
      (row) =>
        row.returnedCount > 0 &&
        !row.unavailable &&
        !row.truncated &&
        !row.gaps.length &&
        input.evidence.items.some((item) => item.sourceKind === row.sourceKind),
    )
  )
    return false;
  try {
    return auditedLocalCompletion(context)?.hasSufficientEvidence(input) === true;
  } catch {
    return false;
  }
}

/** Drop the rejected echo only for the exact closed, audited citation repair.
 * Still send the original evidence, and leave all evidence and output validators in place. */
export function omitsAuditedCitationEnvelopeEcho<T>(
  context: RuntimeContext<T>,
  input: TaskResponderInput,
  reason: string | undefined,
) {
  return (
    reason === 'The task responder returned an invalid envelope: citations.' &&
    auditedLocalCompletion(context)?.omitMalformedCitationEcho === true &&
    input.research?.canRequestEvidence === false &&
    !input.research.candidateTools.length &&
    supportsAuditedLocalCompletion(context) &&
    hasAuditedLocalEvidence(context, input)
  );
}

const accepted = new WeakMap<
  object,
  {
    readonly ordinal: number;
    readonly inputKey: string;
    readonly alreadyKnown: boolean;
  }
>();

/** Use the actual accepted, contiguous LangChain callback pair, the raw and
 * normalized arguments, full covered interval, and revisions still held by this run.
 * A failed/partial/cursor read, new evidence, or provider prose breaks the chain. */
export function observeAuditedLocalRead<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  normalizedInput: JsonObject | undefined,
  batch: EvidenceBatch,
): void {
  const policy = auditedLocalCompletion(context);
  if (!policy) return;
  const previous = accepted.get(context);
  accepted.delete(context);
  const tool = context.options.tools.find((item) => item.id === state.selectedToolId);
  const assistant = context.nativeToolMessages?.at(-2);
  const result = context.nativeToolMessages?.at(-1);
  const operation = state.pendingOperation;
  if (
    context.signal.aborted ||
    context.timedOut() ||
    !normalizedInput ||
    operation?.kind !== 'tool' ||
    state.operationRunId !== context.options.execution.operationRunId ||
    tool?.id !== 'local-health-context' ||
    tool.execution !== 'local_read_only' ||
    tool.sourceKind !== 'personal_record' ||
    !assistant ||
    !AIMessage.isInstance(assistant) ||
    assistant.content !== '' ||
    assistant.tool_calls?.length !== 1 ||
    !result ||
    !ToolMessage.isInstance(result) ||
    batch.items.length ||
    batch.conflicts.length ||
    !batch.coverage.length
  )
    return;
  const [call] = assistant.tool_calls;
  if (!call?.id || call.id !== result.tool_call_id || call.name !== tool.id) return;
  try {
    const readScope = auditedKnownReadScope(normalizedInput, batch, context.currentEvidence);
    if (!readScope) return;
    const inputKey = canonicalJson({
      tool: tool.id,
      original: call.args,
      normalizedInput,
      scope: context.options.execution.allowedScope,
      coverage: batch.coverage,
      references: referencesFromBatch(context.currentEvidence),
    });
    accepted.set(context, {
      ordinal: state.toolCalls,
      inputKey,
      alreadyKnown:
        previous?.ordinal === state.toolCalls - 1 &&
        previous.inputKey === inputKey &&
        provesAuditedKnownReadScope(
          readScope,
          policy.provesKnownRead({
            toolId: tool.id,
            operationRunId: state.operationRunId,
            operationKey: operation.operationKey,
            normalizedInput,
            batch,
          }),
          context.currentEvidence,
        ),
    });
  } catch {
    // Unverified evidence is never itself a reason to stop researching.
  }
}

/** Consult only after the exact current native producer has acknowledged drain. */
export function hasAuditedRepeatedRead<T>(context: RuntimeContext<T>, state: WorkflowState) {
  const receipt = accepted.get(context);
  return (
    !context.signal.aborted &&
    !context.timedOut() &&
    receipt?.ordinal === state.toolCalls &&
    receipt.alreadyKnown
  );
}

export async function fitsAuditedLocalRequest<T>(
  context: RuntimeContext<T>,
  request: LanguageModelRequest,
) {
  const fit = await nativeAnalysisFit(context.options.provider, context.options.execution, request);
  return fit === true && !context.signal.aborted && !context.timedOut();
}
