import { healthSummarySelections as selections } from './healthSummarySelectionReply';
import { runHealthSummaryGeneration } from './healthSummaryGenerationHarness';

/** Profile only synthetic provider and host stages; no prompt, value or identifier is logged. */
export async function profileHealthSummaryGeneration(
  providers: readonly ('on-device' | 'remote')[],
  samples: number,
  modelMs: number,
) {
  for (const [provider, withDocument] of providers.flatMap(kind =>
    [false, true].map(value => [kind, value] as const),
  )) {
    const runs: Awaited<ReturnType<typeof runHealthSummaryGeneration>>[] = [];
    for (let index = 0; index < samples; index++)
      runs.push(
        await runHealthSummaryGeneration({
          provider,
          withDocument,
          reply: selections,
          modelMs,
        }),
      );
    const median = (key: keyof (typeof runs)[0]['stages']) => {
      const values = runs.map(run => run.stages[key]).sort((a, b) => a - b);
      return Math.round(values[Math.floor(values.length / 2)]! * 10) / 10;
    };
    console.info(
      JSON.stringify({
        provider,
        scenario: withDocument ? 'records+document' : 'records',
        samples,
        modelMs,
        outcome: runs.map(run =>
          'failure' in run.outcome ? run.outcome.failure : 'saved',
        )[0],
        modelCalls: runs[0]!.modelCalls,
        ms: Object.fromEntries(
          (
            Object.keys(runs[0]!.stages) as (keyof (typeof runs)[0]['stages'])[]
          ).map(key => [key, median(key)]),
        ),
      }),
    );
  }
}
