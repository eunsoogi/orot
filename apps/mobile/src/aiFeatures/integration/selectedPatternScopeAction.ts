import { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import { createLinkedAbortController } from './linkedAbortController';
import type { HealthPatternToolSource } from './healthPatternSharedTools';
import { bindScopedHealthRun } from './scopedHealthRunRegistry';

export type SelectedPatternScopeAction = {
  controller: AbortController;
  run: ScopedHealthRun;
  tools(source: HealthPatternToolSource): HealthPatternToolSource;
};

/** Retire the old action immediately. Only its owned source-scope cleanup
 * is the barrier for the next action, never its provider/model promise. */
export function startSelectedPatternScopeAction(
  previous: SelectedPatternScopeAction | undefined,
  signal: AbortSignal,
) {
  previous?.controller.abort();
  const previousCleanup = previous?.run.dispose();
  const linked = createLinkedAbortController(signal);
  const run = new ScopedHealthRun(linked.controller.signal);
  const action: SelectedPatternScopeAction = {
    controller: linked.controller,
    run,
    tools: source => input => {
      if (!bindScopedHealthRun(input.registry, run))
        throw new Error('The health pattern action ended.');
      return source(input);
    },
  };
  return { action, linked, previousCleanup };
}
