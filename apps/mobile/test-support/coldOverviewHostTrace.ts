import { observeColdOverviewForTest } from '../src/appEntry/coldOverviewTrace';

const { env } = require('node:process') as {
  env: Record<string, string | undefined>;
};
const { performance: hostPerformance } = require('node:perf_hooks') as {
  performance: { now(): number };
};
const { join } = require('node:path') as {
  join(directory: string, file: string): string;
};
const { writeFileSync } = require('node:fs') as {
  writeFileSync(path: string, content: string): void;
};

/** The output contains only the trace contract. Never serialize app fixtures or assertions. */
export function captureColdOverviewHostTrace(scenario: string) {
  const directory = env.OROT_TEST_COLD_OVERVIEW_TRACE_DIRECTORY;
  if (!directory) return () => {};
  if (!/^[a-z0-9-]+$/.test(scenario))
    throw new Error('Expected a fixed synthetic scenario name.');
  const lines: string[] = [];
  const stop = observeColdOverviewForTest(
    receipt => lines.push(JSON.stringify(receipt)),
    () => hostPerformance.now(),
  );
  return () => {
    stop();
    writeFileSync(
      join(directory, scenario + '.jsonl'),
      lines.join('\n') + '\n',
    );
  };
}
