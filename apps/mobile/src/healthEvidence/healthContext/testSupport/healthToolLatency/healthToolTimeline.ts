import type { HealthToolEvent } from './healthToolProbe';

/** Exclusive stages of one whole tool call, in reporting order. */
export const HEALTH_TOOL_STAGES = [
  'period_resolution',
  'preparation',
  'generation_checks',
  'transaction_wait',
  'calendar',
  'quantities_measurements',
  'quantities_activity',
  'heart_rate_workout_overlap',
  'medications',
  'sleep',
  'symptoms',
  'commit_and_report_assembly',
  'post_read_javascript',
  'other',
] as const;
export type HealthToolStage = (typeof HEALTH_TOOL_STAGES)[number];

export interface HealthToolCallCounts {
  readonly transactions: number;
  readonly readTransactions: number;
  readonly sqlStatements: number;
  readonly generationReads: number;
  readonly aggregateStatements: Readonly<
    Partial<Record<HealthToolStage, number>>
  >;
  readonly rowsReturned: Readonly<Partial<Record<HealthToolStage, number>>>;
  readonly calendarEnumerations: number;
  readonly cacheDecisions: Readonly<Record<string, number>>;
  readonly topicReads: number;
}

export interface HealthToolCallTimeline {
  readonly totalMs: number;
  readonly stageMs: Readonly<Record<HealthToolStage, number>>;
  /** Share of the whole call inside named stages (everything except other). */
  readonly attributedShare: number;
  readonly counts: HealthToolCallCounts;
}

const PHASES = new Set([
  'preparation',
  'generation',
  'transaction_wait',
  'calendar',
  'quantities',
  'medications',
  'sleep',
  'symptoms',
]);
const AGGREGATES = new Set<HealthToolStage>([
  'quantities_measurements',
  'quantities_activity',
  'heart_rate_workout_overlap',
  'medications',
  'sleep',
  'symptoms',
]);

type Span = { from: number; to: number; label: string; topic: number };

/** Attribute every instant between the call start and end to exactly one
 * stage. Trace phases win; then generation SQL; then open transactions; time
 * after a topic's read transaction until the next read is post-read work. */
export function healthToolCallTimeline(
  events: readonly HealthToolEvent[],
  start: number,
  end: number,
  topics: readonly string[],
  calendarEnumerations: number,
): HealthToolCallTimeline {
  const marks = events.filter(event => event.kind === 'mark');
  const sql = events.filter(event => event.kind === 'sql');
  const transactions = events.filter(event => event.kind === 'transaction');
  const phases: Span[] = [];
  const heartStarts: number[] = [];
  const readStarts: number[] = [];
  const cacheDecisions: Record<string, number> = {};
  const open = new Map<string, number>();
  for (const mark of marks) {
    const [stage, outcome] = mark.token.split(':') as [string, string];
    // The tool forwards reader phases as data:context_<phase>_<status>.
    const phase =
      stage === 'data'
        ? /^context_(.+)_(started|completed)$/.exec(outcome)
        : null;
    if (phase && PHASES.has(phase[1]!)) {
      if (phase[1] === 'preparation' && phase[2] === 'started')
        readStarts.push(mark.at);
      if (phase[2] === 'started') open.set(phase[1]!, mark.at);
      else if (open.has(phase[1]!)) {
        phases.push({
          from: open.get(phase[1]!)!,
          to: mark.at,
          label: phase[1]!,
          topic: readStarts.length - 1,
        });
        open.delete(phase[1]!);
      }
    }
    if (stage === 'report_query_heart_rate' && outcome === 'started')
      heartStarts.push(mark.at);
    const cache = /^report_cache_(.+)$/.exec(stage);
    if (cache) cacheDecisions[cache[1]!] = (cacheDecisions[cache[1]!] ?? 0) + 1;
  }
  const readEnds = readStarts.map((from, index) => {
    const next = readStarts[index + 1] ?? end;
    const read = transactions.find(
      tx => tx.entered >= from && tx.entered < next,
    );
    if (read) return read.to;
    // A committed hit opens no report transaction. The generation check is
    // its last read. Registration and projection that follow are post-read
    // JavaScript, while each later freshness query still owns its SQL time.
    const checked = phases.find(
      span => span.topic === index && span.label === 'generation',
    );
    const hit = marks.some(
      mark =>
        mark.at >= from &&
        mark.at < next &&
        mark.token === 'report_cache_committed_hit:completed',
    );
    return checked && hit ? checked.to : next;
  });
  const label = (at: number): HealthToolStage => {
    if (!readStarts.length || at < readStarts[0]!) return 'period_resolution';
    const phase = phases.find(span => span.from <= at && at < span.to);
    if (phase) {
      if (phase.label === 'generation') return 'generation_checks';
      if (phase.label !== 'quantities') return phase.label as HealthToolStage;
      if (heartStarts.some(heart => heart >= phase.from && heart <= at))
        return 'heart_rate_workout_overlap';
      return topics[phase.topic] === 'activity'
        ? 'quantities_activity'
        : 'quantities_measurements';
    }
    if (sql.some(s => s.generation && s.from <= at && at < s.to))
      return 'generation_checks';
    if (transactions.some(tx => tx.entered <= at && at < tx.to))
      return 'commit_and_report_assembly';
    const read = readStarts.findIndex(
      (from, index) => from <= at && at < readEnds[index]!,
    );
    return read < 0 ? 'post_read_javascript' : 'other';
  };
  const cuts = [
    ...new Set(
      [
        start,
        end,
        ...marks.map(mark => mark.at),
        ...sql.flatMap(s => [s.from, s.to]),
        ...transactions.flatMap(tx => [tx.from, tx.entered, tx.to]),
      ].filter(at => at >= start && at <= end),
    ),
  ].sort((a, b) => a - b);
  const stageMs = Object.fromEntries(
    HEALTH_TOOL_STAGES.map(stage => [stage, 0]),
  ) as Record<HealthToolStage, number>;
  for (let index = 1; index < cuts.length; index++) {
    const from = cuts[index - 1]!;
    const to = cuts[index]!;
    stageMs[label((from + to) / 2)] += to - from;
  }
  const aggregateStatements: Partial<Record<HealthToolStage, number>> = {};
  const rowsReturned: Partial<Record<HealthToolStage, number>> = {};
  for (const statement of sql) {
    const stage = label((statement.from + statement.to) / 2);
    rowsReturned[stage] = (rowsReturned[stage] ?? 0) + statement.rows;
    if (AGGREGATES.has(stage))
      aggregateStatements[stage] = (aggregateStatements[stage] ?? 0) + 1;
  }
  const totalMs = end - start;
  return {
    totalMs,
    stageMs,
    attributedShare: totalMs > 0 ? 1 - stageMs.other / totalMs : 1,
    counts: {
      transactions: transactions.length,
      readTransactions: readStarts.filter((from, index) =>
        transactions.some(
          tx => tx.entered >= from && tx.to <= readEnds[index]!,
        ),
      ).length,
      sqlStatements: sql.length,
      generationReads: sql.filter(statement => statement.generation).length,
      aggregateStatements,
      rowsReturned,
      calendarEnumerations,
      cacheDecisions,
      topicReads: readStarts.length,
    },
  };
}
