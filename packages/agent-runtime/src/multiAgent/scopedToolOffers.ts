import type { LanguageModelRequest } from '@orot/model-runtime';
import { canReserveToolModelCall } from './evidenceToolModelBudget';
import { availableEvidenceTools } from './initialEvidenceSearch';
import { evidenceToolInScope } from './researchAvailability';
import { validLocalActions } from './actionContracts';
import { permitsOwnedConsultedTool } from './ownedInitialConsultedRead';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';

/** Declarations this invocation may still show. An ordered request checks scope
 * and action validity here, independently of any remaining budget. */
export function scopedToolOffers<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  request: LanguageModelRequest,
  requiredKind: string | undefined,
) {
  const { execution, actions, confirmTerminalLocalAction } = context.options;
  const ordered = request.conversationPrefix !== undefined;
  const reads = availableEvidenceTools(context.options, state).filter(
    (tool) =>
      permitsOwnedConsultedTool(context, tool) &&
      (!requiredKind || tool.sourceKind === requiredKind) &&
      (!ordered || evidenceToolInScope(execution.allowedScope, tool)),
  );
  const mutations =
    requiredKind ||
    (ordered && !validLocalActions(actions, execution.allowedScope, confirmTerminalLocalAction))
      ? []
      : (actions ?? []);
  // A declared result is no evidence, so it cannot answer a required lookup.
  const declaredResults = requiredKind ? [] : (context.options.declaredResultTools ?? []);
  return { reads, mutations, declaredResults };
}

/** The names of the listed tools that can run now, in list order. A tool that
 * answers a declared result, or a read outside the scope, is not one of them. */
export function usableToolNames<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
): string[] {
  const { reads, mutations } = scopedToolOffers(context, state, { messages: [] }, undefined);
  const { allowedScope } = context.options.execution;
  return [
    ...reads.filter(
      (tool) => canReserveToolModelCall(tool, state) && evidenceToolInScope(allowedScope, tool),
    ),
    ...mutations,
  ].map(({ id }) => id);
}
