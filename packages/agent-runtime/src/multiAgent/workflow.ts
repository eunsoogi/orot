import type { JsonValue } from '@orot/model-runtime';
import { normalizeThreadId } from '../checkpointConfig';
import type {
  MultiAgentInvocation,
  MultiAgentRunResult,
  MultiAgentWorkflowOptions,
} from './contracts';
import type { WorkflowResultPublication } from './workflowResultPublication';
import { createWorkflowRunControl } from './workflowRunControl';
import { validBudget, validIdentity } from './workflowSupport';
import { withCheckpointThreadLock } from './workflowCheckpoint';
import { runMultiAgentWorkflowUnlocked } from './workflowRun';

/** Whether a run with these options passes the checks that come before its first
 * model call. A caller that uses up a saved point asks this before it does so. */
export const isMultiAgentWorkflowRunnable = <TResult>(
  options: MultiAgentWorkflowOptions<TResult>,
): boolean => validIdentity(options) && validBudget(options);

// Coordinates validated graph runs and restores saved evidence only after source checks pass.
export function runMultiAgentWorkflow<TResult = JsonValue>(
  options: MultiAgentWorkflowOptions<TResult>,
  invocation: MultiAgentInvocation = {},
  publication?: WorkflowResultPublication<NoInfer<TResult>>,
): Promise<MultiAgentRunResult<TResult>> {
  const threadId = normalizeThreadId(invocation.config?.configurable?.thread_id);
  if (options.checkpointer && threadId !== undefined) {
    if (!isMultiAgentWorkflowRunnable(options)) {
      return runMultiAgentWorkflowUnlocked(options, invocation, undefined, publication);
    }
    const runControl = createWorkflowRunControl(
      invocation.signal,
      options.execution.budget.executionLimits === 'unbounded'
        ? null
        : options.execution.budget.timeoutMs,
    );
    return withCheckpointThreadLock(threadId, runControl.signal, () =>
      runMultiAgentWorkflowUnlocked(options, invocation, runControl, publication),
    )
      .then((result) =>
        result.status === 'completed'
          ? result.value
          : runMultiAgentWorkflowUnlocked(options, invocation, runControl, publication),
      )
      .finally(runControl.dispose);
  }
  return runMultiAgentWorkflowUnlocked(options, invocation, undefined, publication);
}
