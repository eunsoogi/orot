import type { LanguageModelResponse } from '@orot/model-runtime';
import type { TaskResponderInput } from './contracts';
import { fitsSelectedAnalysisContext, nativeAnalysisFit } from './nativeContextTokens';
import {
  bindStagedFinalEvidenceProjection,
  hasBoundStagedFinalEvidenceProjection,
  stagedFinalEvidenceProjection,
  type StagedFinalEvidenceProjection,
} from './stagedFinalEvidenceProjection';
import { hasPreparedInitialStagedLocalRead } from './initialStagedLocalRead';
import { auditedLocalCompletion, hasAuditedLocalEvidence } from './auditedLocalStagedCompletion';
import { buildTaskRequest, type TaskRequestBuild } from './requests';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

export function usesStructuredStagedAdmission<T>(context: RuntimeContext<T>) {
  return (
    context.options.task.preferStructuredStagedFinal &&
    context.options.provider.capabilities.structuredOutput &&
    (auditedLocalCompletion(context) !== undefined || hasPreparedInitialStagedLocalRead(context))
  );
}

/** Use the exact shared typed schema first. Only a proved pre-dispatch size
 * denial can try the already approved portable representation. */
export async function buildAdmittedStagedFinal<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  input: TaskResponderInput,
  correction?: { readonly instruction: string; readonly precedingResponse?: LanguageModelResponse },
): Promise<
  TaskRequestBuild | { status: 'budget_exceeded' } | { status: 'context_admission_unavailable' }
> {
  const { provider, task, execution } = context.options;
  const { budget } = state;
  if (auditedLocalCompletion(context)) {
    if (!hasAuditedLocalEvidence(context, input)) return { status: 'unsupported_input' };
    const result = await admit(undefined, true);
    return result.status === 'projection_unavailable' ? { status: 'unsupported_input' } : result;
  }
  if (usesStructuredStagedAdmission(context)) {
    const projection = stagedFinalEvidenceProjection(context, state, input);
    const alreadyProjected = hasBoundStagedFinalEvidenceProjection(context);
    if (alreadyProjected && !projection) return { status: 'unsupported_input' };
    const result = await admit(projection);
    return result.status === 'projection_unavailable'
      ? alreadyProjected
        ? { status: 'unsupported_input' }
        : admit().then((stock) =>
            stock.status === 'projection_unavailable' ? { status: 'unsupported_input' } : stock,
          )
      : result;
  }

  async function admit(
    projection?: StagedFinalEvidenceProjection,
    strict = false,
  ): Promise<
    | TaskRequestBuild
    | { status: 'budget_exceeded' }
    | { status: 'context_admission_unavailable' }
    | { status: 'projection_unavailable' }
  > {
    const previous = projection ? undefined : correction?.precedingResponse;
    const project = (
      candidate: TaskRequestBuild,
    ): TaskRequestBuild | { status: 'projection_unavailable' } => {
      if (!projection || candidate.status !== 'ready') return candidate;
      const request = projection.projectRequest(candidate.request);
      return request ? { status: 'ready', request } : { status: 'projection_unavailable' };
    };
    const accepted = (candidate: Extract<TaskRequestBuild, { status: 'ready' }>) => {
      if (projection && !bindStagedFinalEvidenceProjection(context, input, projection))
        return { status: 'unsupported_input' } as const;
      return candidate;
    };
    const structured = project(
      await buildTaskRequest(
        provider,
        {
          ...task,
          scopedFinalSystemPrompt:
            task.structuredStagedSystemPrompt ?? task.scopedFinalSystemPrompt,
          closedPortableResultInstructions: undefined,
          compactPortableResultInstructions: undefined,
        },
        input,
        budget,
        correction?.instruction,
        previous,
      ),
    );
    if (structured.status !== 'ready') return structured;
    if (!structured.request.responseFormat) return { status: 'unsupported_input' };
    if (strict) {
      if (structured.request.tools?.length) return { status: 'unsupported_input' };
      const fit = await nativeAnalysisFit(provider, execution, structured.request);
      // A missing or failed count cannot authorize dispatch, but is not an overage.
      if (fit === undefined) return { status: 'context_admission_unavailable' };
      return fit && !context.signal.aborted && !context.timedOut()
        ? accepted(structured)
        : { status: 'budget_exceeded' };
    }
    const fit = await nativeAnalysisFit(provider, execution, structured.request);
    if (fit === true) return accepted(structured);
    // Unknown counting does not authorize a format or evidence-view change.
    if (fit === undefined || context.signal.aborted) return { status: 'unsupported_input' };
    const portable = project(
      await buildTaskRequest(provider, task, input, budget, correction?.instruction, previous),
    );
    if (portable.status !== 'ready') return portable;
    if (portable.request.responseFormat) return { status: 'budget_exceeded' };
    return (await nativeAnalysisFit(provider, execution, portable.request)) === true
      ? accepted(portable)
      : { status: 'budget_exceeded' };
  }

  const stock = await buildTaskRequest(
    provider,
    task,
    input,
    budget,
    correction?.instruction,
    correction?.precedingResponse,
  );
  if (stock.status !== 'ready') return stock;
  return (await fitsSelectedAnalysisContext(
    provider,
    execution,
    stock.request,
    budget.contextWindowTokens,
  ))
    ? stock
    : { status: 'budget_exceeded' };
}
