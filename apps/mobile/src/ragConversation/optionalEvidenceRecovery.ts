import type { TaskResponderContract } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { conversationToolIds } from '../conversationTools/conversationToolDeclarations';
import { requestsLiteratureExplanation } from './literatureIntent';
import { requestsExplicitWebSearch } from './publicSearchFallback';
import { isObject } from './taskHistory';

/** Recovery rules of a possibility analysis, for every model location. A live
 * run and a continuation after a restart both derive them here from the same
 * saved request and context, so they are never part of the saved identity.
 * A request that names the web or literature keeps that source mandatory, and
 * a literature read always keeps its own unknown-error boundary. */
export function withOptionalEvidenceRecovery<T>(
  task: TaskResponderContract<T>,
  turn: { readonly request: string; readonly context: JsonValue },
): TaskResponderContract<T> {
  if (!isObject(turn.context) || turn.context.intent !== 'possibilities')
    return task;
  const sourceRequired =
    requestsLiteratureExplanation(turn.request) ||
    requestsExplicitWebSearch(turn.request);
  return {
    ...task,
    allowUnofferedToolRecovery: true,
    allowOptionalExternalFallback: sourceRequired
      ? false
      : toolId => toolId !== conversationToolIds.literature,
  };
}
