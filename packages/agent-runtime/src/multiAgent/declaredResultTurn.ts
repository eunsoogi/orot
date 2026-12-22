import type { ToolCall } from '@orot/model-runtime';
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
  /** Note one call that got its declared result, with the model's own input. */
  returned(call: Pick<ToolCall, 'name' | 'arguments'>): void;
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
    returned({ name, arguments: input }) {
      const key = canonicalJson([name, input]);
      count += 1;
      settled ||= inputs.has(key) || count >= MAX_DECLARED_RESULTS_PER_TURN;
      inputs.add(key);
    },
    settled: () => settled,
  };
}
