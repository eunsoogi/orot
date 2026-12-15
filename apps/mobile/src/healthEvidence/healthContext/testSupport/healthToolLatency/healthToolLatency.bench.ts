import {
  runHealthToolCalls,
  withSyntheticHealthDatabase,
} from './healthToolLatency';
import {
  formatHealthToolLatencyReport,
  type HealthToolSizeResult,
} from './healthToolLatencyReport';
import type { HealthToolRun } from './healthToolLatency';

/** Host benchmark, outside the default Jest inventory and never a CI gate:
 *   pnpm --filter @orot/mobile run bench:health-tool
 * Optional: OROT_HEALTH_TOOL_BENCH_DAYS=30,365,1095, OROT_HEALTH_TOOL_BENCH_RUNS=5
 * (at least 5), OROT_HEALTH_TOOL_BENCH_JSON=<file> for the raw per-run results. */
const os = require('node:os') as {
  cpus(): { model: string }[];
  platform(): string;
  release(): string;
  arch(): string;
  totalmem(): number;
};
const { writeFileSync } = require('node:fs') as {
  writeFileSync(path: string, data: string): void;
};

const { env, stdout, version } = require('node:process') as {
  env: Record<string, string | undefined>;
  stdout: { write(text: string): void };
  version: string;
};
const sizes = (env.OROT_HEALTH_TOOL_BENCH_DAYS ?? '30,365,1095')
  .split(',')
  .map(value => Number(value));
const runs = Number(env.OROT_HEALTH_TOOL_BENCH_RUNS ?? 5);

jest.setTimeout(6 * 60 * 60_000);

test('reports the stage table of one health record tool call', async () => {
  if (!sizes.every(days => Number.isSafeInteger(days) && days > 0))
    throw new RangeError('OROT_HEALTH_TOOL_BENCH_DAYS needs positive days.');
  if (!Number.isSafeInteger(runs) || runs < 5)
    throw new RangeError('OROT_HEALTH_TOOL_BENCH_RUNS needs at least 5 runs.');
  const results: HealthToolSizeResult[] = [];
  let sqlite = '';
  for (const days of sizes)
    results.push(
      await withSyntheticHealthDatabase(days, async (database, rows) => {
        sqlite = String(
          (await database.execute('SELECT sqlite_version() AS v')).rows[0]!.v,
        );
        const measured: HealthToolRun[] = [];
        for (let run = 0; run < runs; run++)
          measured.push(await runHealthToolCalls(database));
        return { days, rows, runs: measured };
      }),
    );
  const host = {
    machine: `${os.cpus()[0]?.model ?? 'unknown CPU'} x${os.cpus().length}`,
    memory: `${Math.round(os.totalmem() / 2 ** 30)} GiB`,
    os: `${os.platform()} ${os.release()} ${os.arch()}`,
    node: version,
    sqlite: `${sqlite} (node:sqlite, file database, WAL)`,
  };
  const report = formatHealthToolLatencyReport(results, host);
  stdout.write(`\n${report}\n`);
  if (env.OROT_HEALTH_TOOL_BENCH_JSON)
    writeFileSync(
      env.OROT_HEALTH_TOOL_BENCH_JSON,
      JSON.stringify({ host, results }, null, 1),
    );
  expect(results.every(size => size.runs.length === runs)).toBe(true);
  // The named stages must account for at least 95% of every measured call.
  for (const size of results)
    for (const run of size.runs)
      for (const call of [run.first, run.second])
        expect(call.attributedShare).toBeGreaterThanOrEqual(0.95);
});
