import type { JsonObject, ToolCall } from '@orot/model-runtime';
import type { DeclaredToolResult } from './declaredResultTools';
import { canonicalJson } from './protocol';

/**
 * How many declared results one turn returns before its final step. Each one
 * stays in the next request, so this is the most that still leaves a first
 * Conversation question inside an 8,192-token window when every refused call
 * copies that question. Every model uses the same number.
 */
export const MAX_DECLARED_RESULTS_PER_TURN = 16;

/**
 * Counts the declared results of one turn. A declared result never changes
 * within a turn, so asking again with the same input cannot help the model:
 * the next request is then the final step without tools. Every model and
 * feature uses this same rule. Nothing here is shown to the user.
 */
export interface DeclaredResultTurn {
  /**
   * What the model reads for one call, counted with the model's own input. The
   * first result of a turn also names the listed tools that can act in this
   * request, by name only and none when nothing can. The bound is lower than
   * the longest list, so the names lead a model to a tool that applies.
   */
  answer(
    call: Pick<ToolCall, 'name' | 'arguments'>,
    result: DeclaredToolResult,
    usableTools: readonly string[],
  ): JsonObject;
  /** True when the next request must be the final step without tools. */
  settled(): boolean;
}

/** `prior` continues a paused turn, whose earlier inputs were never saved. */
export function declaredResultTurn(
  prior: { readonly count: number; readonly settled: boolean } = { count: 0, settled: false },
): DeclaredResultTurn {
  const inputs = new Set<string>();
  let { count, settled } = prior;
  return {
    answer({ name, arguments: input }, result, usableTools) {
      const first = count === 0;
      const key = canonicalJson([name, input]);
      count += 1;
      settled ||= inputs.has(key) || count >= MAX_DECLARED_RESULTS_PER_TURN;
      inputs.add(key);
      return { ...result, ...(first && { usableTools: [...usableTools] }) };
    },
    settled: () => settled,
  };
}
