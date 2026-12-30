import { permitsOwnedConsultedTool } from './ownedInitialConsultedRead';
import { executionLimit } from './executionLimits';
import { availableEvidenceTools } from './initialEvidenceSearch';
import type { JsonObject } from '@orot/model-runtime';
import { isSourceAllowed } from './evidence';
import { callModelWithEvidenceFreshness } from './modelCallFreshness';
import { buildResearchRequest, buildTaskRequest, responderResearchAvailability } from './requests';
import { decodeResearchPlan } from './researchResponse';
import { canceled, completeState, operationKey, reportProgress, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { canonicalJson, utf8ByteLength } from './protocol';
import { createSearchNodes } from './searchNodes';
import { canReserveToolModelCall } from './evidenceToolModelBudget';
import { consumeTaskModelResponse, finishModelFailure } from './taskResponse';

// These nodes implement the role handoff; search remains a selected deterministic tool call.
export function createNodes<TResult>(context: RuntimeContext<TResult>) {
  const { options } = context;
  const searchNodes = createSearchNodes(context);
  const prepareResponder = async (
    state: WorkflowState,
    phase: 'task_response' | 'revised_response' = 'task_response',
  ) => {
    if (context.signal.aborted) {
      canceled(context);
      return completeState();
    }
    if (state.modelCalls >= executionLimit(state.budget, 'maxModelCalls')) {
      stop(context, 'The model call budget was exhausted.', 'budget_exceeded');
      return completeState();
    }
    reportProgress(context, { type: 'model_started', phase });
    return {
      phase,
      modelCalls: state.modelCalls + 1,
      pendingOperation: {
        kind: 'model' as const,
        operationKey: operationKey('model', state.modelCalls + 1),
      },
      terminal: false,
    };
  };

  const invokeTaskResponse = async (state: WorkflowState, revised: boolean) => {
    if (state.pendingOperation?.kind !== 'model') {
      stop(
        context,
        revised ? 'The revision handoff was incomplete.' : 'The responder handoff was incomplete.',
        'invalid_output',
      );
      return completeState();
    }
    const input = {
      request: options.request,
      context:
        context.selectedConversationContext ??
        options.conversationHistorySizing?.currentContext() ??
        options.context,
      evidence: context.currentEvidence,
      research: responderResearchAvailability(
        options.execution,
        availableEvidenceTools(options, state).filter((tool) =>
          permitsOwnedConsultedTool(context, tool),
        ),
        state,
        revised,
        options.provider.capabilities.toolCalling,
      ),
    };
    const request = await buildTaskRequest(options.provider, options.task, input, state.budget);
    if (request.status === 'unsupported_input') {
      context.outcome = {
        status: 'unavailable',
        reason: 'The selected provider cannot accept this task input.',
        providerErrorCode: 'unsupported_input',
      };
      return completeState();
    }
    if (request.status !== 'ready') {
      stop(
        context,
        revised
          ? 'The revised task request was invalid.'
          : 'The task responder request was invalid.',
        'invalid_output',
      );
      return completeState();
    }
    if (options.conversationHistorySizing) {
      // The linked task input is mutable only inside this node. Every existing
      // observer/validator sees the selected context before provider dispatch.
      context.activeConversationTask = {
        originalBase: request.request,
        historyEnvelope: options.conversationHistorySizing.historyEnvelope,
        base: request.request,
        async build(selected) {
          const rebuilt = await buildTaskRequest(
            options.provider,
            options.task,
            { ...input, context: selected },
            state.budget,
          );
          return rebuilt.status === 'ready' ? rebuilt.request : undefined;
        },
        accept(selected, base) {
          input.context = selected;
          context.selectedConversationContext = selected;
          if (context.activeConversationTask) context.activeConversationTask.base = base;
        },
      };
    }
    try {
      return await consumeTaskModelResponse(context, state, request.request, input, revised);
    } finally {
      context.activeConversationTask = undefined;
    }
  };

  const invokeResponder = async (state: WorkflowState) => invokeTaskResponse(state, false);

  const prepareResearcher = async (state: WorkflowState) => {
    if (context.signal.aborted) {
      canceled(context);
      return completeState();
    }
    if (!state.evidenceNeed || availableEvidenceTools(options, state).length === 0) {
      stop(context, 'No bounded evidence search is available for this request.');
      return completeState();
    }
    if (state.researchCycles >= executionLimit(state.budget, 'maxResearchCycles')) {
      stop(context, 'The evidence research cycle budget was exhausted.', 'budget_exceeded');
      return completeState();
    }
    if (state.modelCalls >= executionLimit(state.budget, 'maxModelCalls')) {
      stop(context, 'The model call budget was exhausted.', 'budget_exceeded');
      return completeState();
    }
    reportProgress(context, {
      type: 'model_started',
      phase: 'evidence_research',
    });
    return {
      phase: 'evidence_research' as const,
      modelCalls: state.modelCalls + 1,
      researchCycles: state.researchCycles + 1,
      pendingOperation: {
        kind: 'model' as const,
        operationKey: operationKey('model', state.modelCalls + 1),
      },
      terminal: false,
    };
  };

  const invokeResearcher = async (state: WorkflowState) => {
    if (!state.evidenceNeed || state.pendingOperation?.kind !== 'model') {
      stop(context, 'The evidence research handoff was incomplete.', 'invalid_output');
      return completeState();
    }
    const request = await buildResearchRequest(
      options.provider,
      options.request,
      state.evidenceNeed,
      options.execution.allowedScope,
      availableEvidenceTools(options, state).filter((tool) => canReserveToolModelCall(tool, state)),
      state.budget,
      options.task.portableResearchPlanner === true,
    );
    const outcome = await callModelWithEvidenceFreshness(context, request);
    if (!outcome) return completeState();
    if (outcome.status !== 'response') return finishModelFailure(context, outcome);
    const plan = await decodeResearchPlan(
      outcome.response,
      executionLimit(state.budget, 'maxPayloadBytes'),
    );
    const tool =
      plan &&
      availableEvidenceTools(options, state).find((candidate) => candidate.id === plan.toolId);
    let input: JsonObject | undefined;
    try {
      input = tool && plan ? tool.parseInput(plan.input) : undefined;
    } catch {
      input = undefined;
    }
    if (
      !plan ||
      !tool ||
      plan.sourceKind !== tool.sourceKind ||
      !isSourceAllowed(options.execution.allowedScope, tool.sourceKind) ||
      !input
    ) {
      stop(
        context,
        'The researcher selected an invalid or out-of-scope tool input.',
        'invalid_output',
      );
      return completeState();
    }
    if (utf8ByteLength(canonicalJson(input)) > executionLimit(state.budget, 'maxPayloadBytes')) {
      stop(context, 'The researcher tool input exceeded the payload limit.', 'budget_exceeded');
      return completeState();
    }
    context.researchInput = input;
    return {
      phase: 'evidence_search' as const,
      selectedToolId: plan.toolId,
      pendingOperation: undefined,
    };
  };

  const prepareRevision = async (state: WorkflowState) =>
    prepareResponder(state, 'revised_response');
  const invokeRevision = async (state: WorkflowState) => invokeTaskResponse(state, true);

  return {
    prepareResponder,
    invokeResponder,
    prepareResearcher,
    invokeResearcher,
    ...searchNodes,
    prepareRevision,
    invokeRevision,
  };
}
