import type { HealthToolCallResult, HealthToolRun } from './healthToolLatency';
import { HEALTH_TOOL_STAGES } from './healthToolTimeline';

export interface HealthToolSizeResult {
  readonly days: number;
  readonly rows: Readonly<Record<string, number>>;
  readonly runs: readonly HealthToolRun[];
}

export function median(values: readonly number[]): number {
  if (!values.length) throw new RangeError('A median needs values.');
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

type Call = 'first' | 'second';
const ms = (value: number) => value.toFixed(value < 10 ? 2 : 1);
const share = (value: number, total: number) =>
  total > 0 ? `${((value / total) * 100).toFixed(1)}%` : '-';

function medianCall(runs: readonly HealthToolRun[], call: Call) {
  const calls = runs.map(run => run[call]);
  const stageMs = Object.fromEntries(
    HEALTH_TOOL_STAGES.map(stage => [
      stage,
      median(calls.map(result => result.stageMs[stage])),
    ]),
  ) as Record<(typeof HEALTH_TOOL_STAGES)[number], number>;
  return {
    totalMs: median(calls.map(result => result.totalMs)),
    attributedShare: Math.min(...calls.map(result => result.attributedShare)),
    stageMs,
  };
}

/** Counts are deterministic for a fixed fixture. Report any run that differs. */
function stableCounts(runs: readonly HealthToolRun[], call: Call) {
  const encoded = runs.map(run => JSON.stringify(run[call].counts));
  return {
    counts: runs[0]![call].counts,
    stable: encoded.every(value => value === encoded[0]),
  };
}

function stageTable(sizes: readonly HealthToolSizeResult[], call: Call) {
  const medians = sizes.map(size => medianCall(size.runs, call));
  const header = `| Stage | ${sizes.map(size => `${size.days} days (ms)`).join(' | ')} | ${sizes.map(size => `${size.days} days share`).join(' | ')} |`;
  const divider = `|---|${sizes.map(() => '---:').join('|')}|${sizes.map(() => '---:').join('|')}|`;
  const lines = HEALTH_TOOL_STAGES.map(
    stage =>
      `| ${stage} | ${medians.map(m => ms(m.stageMs[stage])).join(' | ')} | ${medians.map(m => share(m.stageMs[stage], m.totalMs)).join(' | ')} |`,
  );
  lines.push(
    `| **whole call** | ${medians.map(m => `**${ms(m.totalMs)}**`).join(' | ')} | ${medians.map(m => `${(m.attributedShare * 100).toFixed(1)}% named`).join(' | ')} |`,
  );
  return [header, divider, ...lines].join('\n');
}

function countTable(sizes: readonly HealthToolSizeResult[], call: Call) {
  const counts = sizes.map(size => stableCounts(size.runs, call));
  const row = (
    label: string,
    read: (c: HealthToolCallResult['counts']) => unknown,
  ) => `| ${label} | ${counts.map(c => String(read(c.counts))).join(' | ')} |`;
  const aggregate = (c: HealthToolCallResult['counts']) =>
    Object.entries(c.aggregateStatements)
      .map(([stage, n]) => `${stage} ${n}`)
      .join(', ') || '0';
  const rows = (c: HealthToolCallResult['counts']) =>
    Object.entries(c.rowsReturned)
      .filter(([, n]) => n > 0)
      .map(([stage, n]) => `${stage} ${n}`)
      .join(', ');
  return [
    `| Count per call | ${sizes.map(size => `${size.days} days`).join(' | ')} |`,
    `|---|${sizes.map(() => '---').join('|')}|`,
    row(
      'transactions (read transactions)',
      c => `${c.transactions} (${c.readTransactions})`,
    ),
    row('topic reads', c => c.topicReads),
    row('SQL statements', c => c.sqlStatements),
    row('generation reads', c => c.generationReads),
    row('aggregate statements', aggregate),
    row('calendar enumerations', c => c.calendarEnumerations),
    row('report cache decisions', c => JSON.stringify(c.cacheDecisions)),
    row('rows returned by SQL', rows),
    `| identical in every run | ${counts.map(c => (c.stable ? 'yes' : 'no')).join(' | ')} |`,
  ].join('\n');
}

export function formatHealthToolLatencyReport(
  sizes: readonly HealthToolSizeResult[],
  host: Readonly<Record<string, string>>,
) {
  const runs = sizes[0]?.runs.length ?? 0;
  return [
    '## Health record tool call: stage times (synthetic, host only)',
    '',
    `Host: ${Object.entries(host)
      .map(([key, value]) => `${key} ${value}`)
      .join('; ')}.`,
    `Median of ${runs} runs per size. Each run opens a new local evidence owner and makes one cold default call, then a second identical call one minute later. Device timing is not claimed.`,
    'Raw rows visited are not reported: node:sqlite does not expose SQLite statement counters. Rows returned by SQL are reported instead.',
    '',
    `| Fixture rows | ${sizes.map(size => `${size.days} days`).join(' | ')} |`,
    `|---|${sizes.map(() => '---:').join('|')}|`,
    ...Object.keys(sizes[0]?.rows ?? {}).map(
      table =>
        `| ${table} | ${sizes.map(size => size.rows[table]).join(' | ')} |`,
    ),
    '',
    '### First call',
    '',
    stageTable(sizes, 'first'),
    '',
    countTable(sizes, 'first'),
    '',
    '### Second identical call, same process, unchanged data',
    '',
    stageTable(sizes, 'second'),
    '',
    countTable(sizes, 'second'),
    '',
    `Output digests (first call): ${sizes
      .map(
        size =>
          `${size.days} days ${size.runs[0]!.first.outputSha256.slice(0, 16)}${size.runs.every(run => run.first.outputSha256 === size.runs[0]!.first.outputSha256) ? '' : ' (differs between runs)'}`,
      )
      .join(', ')}.`,
  ].join('\n');
}
