import { END } from '@langchain/langgraph/web';
import { makeGraph } from '../src/multiAgent/workflowGraph';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import type { WorkflowState } from '../src/multiAgent/state';
import { pausedAt, waitingSteps } from './multiAgent-waiting-step-fixture';

type Paused = Awaited<ReturnType<typeof pausedAt>>;
/** What can happen to the private context of a waiting step before the person continues. */
const contextFaults = {
  missing: ({ records }: Paused, key: string) => records.delete(key),
  invalidated: ({ records }: Paused, key: string) => {
    records.get(key)!.state = { status: 'invalidated' };
  },
  changed: ({ records }: Paused, key: string) => {
    const saved = JSON.parse(records.get(key)!.input);
    records.get(key)!.input = JSON.stringify({
      ...saved,
      binding: { ...saved.binding, modelCalls: saved.binding.modelCalls + 1 },
    });
  },
};
const locations = [
  { recipient: 'device', remoteProcessing: false },
  { recipient: 'selected-account', remoteProcessing: true },
] as const;
// The step and the recipient are read by separate code, so every value of both runs once.
const cases = waitingSteps.map((waiting, row) => ({
  ...waiting,
  ...locations[row % locations.length]!,
}));

describe.each(cases)('$step waiting for a decision ($recipient)', (waiting) => {
  test.each(Object.keys(contextFaults) as (keyof typeof contextFaults)[])(
    'ends with the outdated-evidence result when its saved context is %s',
    async (fault) => {
      const run = await pausedAt(waiting.step, waiting);
      expect(run.first).toMatchObject({
        status: 'paused',
        checkpoint: { phase: waiting.phase, awaitingAuthorization: waiting.operation },
      });
      const sent = run.dispatches();
      contextFaults[fault](run, `${waiting.operation}:context`);

      const { result, checkpoints } = await run.resume();

      expect(result).toMatchObject({
        status: 'stale_evidence',
        reason: 'Prepared operation context is no longer current.',
        checkpoint: { phase: 'complete', terminal: true },
      });
      expect(result.checkpoint.awaitingAuthorization).toBeUndefined();
      expect(run.dispatches()).toEqual(sent);
      // Only the step that ended the run is saved.
      expect(checkpoints).toBe(1);

      // The finished run is not a waiting run any more, so another attempt writes nothing.
      const again = await run.resume();
      expect(again.result.status).toBe('stale_evidence');
      expect(again.checkpoints).toBe(0);
      expect(run.dispatches()).toEqual(sent);
    },
  );

  test('continues exactly once when its saved context is unchanged', async () => {
    const run = await pausedAt(waiting.step, waiting);
    expect(run.first.status).toBe('paused');
    const { result } = await run.resume();
    expect(result.status).toBe('result');
    expect(run.dispatches()).toEqual(
      waiting.step === 'executeAction'
        ? { models: 2, searches: 0, actions: 1 }
        : { models: 3, searches: 1, actions: 0 },
    );
  });
});

test('no conditional edge leaves a terminal state for another step', async () => {
  const { branches } = makeGraph({} as RuntimeContext<unknown>).builder;
  const edges = Object.entries(branches).flatMap(([node, conditions]) =>
    Object.values(conditions).map((branch) => ({ node, branch })),
  );
  // One edge after each node; a new node must be covered here as well.
  expect(edges.map(({ node }) => node).sort()).toEqual(
    [
      'checkpointStart',
      'executeAction',
      'executeSearch',
      'invokeResearcher',
      'invokeResponder',
      'invokeRevision',
      'prepareAction',
      'prepareResearcher',
      'prepareResponder',
      'prepareRevision',
      'prepareSearch',
    ].sort(),
  );
  const phases = [...waitingSteps.map(({ phase }) => phase), 'complete' as const];
  for (const { node, branch } of edges)
    for (const phase of phases)
      for (const awaitingAuthorization of [undefined, 'model-1', 'tool-1']) {
        const state = { phase, awaitingAuthorization, terminal: true } as WorkflowState;
        const next = await branch.path.invoke(state);
        expect({ node, phase, awaitingAuthorization, next: branch.ends?.[next] ?? next }).toEqual({
          node,
          phase,
          awaitingAuthorization,
          next: END,
        });
      }
});
