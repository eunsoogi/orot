import type { SqlDatabase, SqlExecutor } from '@orot/storage';

/** Closed span names, counts and durations for the host first-answer profile.
 * Spans carry no SQL parameters, prompts, answers or record identifiers. */
export type Span = { name: string; start: number; end: number };

export function tracer() {
  const spans: Span[] = [];
  const counts = new Map<string, number>();
  const count = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
  return {
    spans,
    counts,
    count,
    async span<T>(name: string, work: () => Promise<T>): Promise<T> {
      const start = performance.now();
      count(name);
      try {
        return await work();
      } finally {
        spans.push({ name, start, end: performance.now() });
      }
    },
  };
}
export type Trace = ReturnType<typeof tracer>;

/** Length of the union of `intervals` inside [from, to], minus `exclude`. */
export function covered(
  intervals: readonly Span[],
  from: number,
  to: number,
  exclude: readonly Span[] = [],
) {
  const merge = (list: readonly Span[]) => {
    const out: [number, number][] = [];
    for (const [a, b] of list
      .map(s => [Math.max(from, s.start), Math.min(to, s.end)] as const)
      .filter(([start, end]) => end > start)
      .sort((x, y) => x[0] - y[0])) {
      const last = out.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  };
  const minus = merge(exclude);
  let total = 0;
  for (const [a, b] of merge(intervals)) {
    let length = b - a;
    for (const [c, d] of minus)
      length -= Math.max(0, Math.min(b, d) - Math.max(a, c));
    total += length;
  }
  return total;
}

/** Pair independent diagnostic stages without a nested validation closing a
 * data interval. Only completed intervals contribute to the host profile. */
export function stageSpans(
  diagnostics: readonly { stage: string; outcome: string; at: number }[],
  name: string,
): Span[] {
  const starts: number[] = [];
  const spans: Span[] = [];
  for (const item of diagnostics) {
    if (item.stage !== name) continue;
    if (item.outcome === 'started') starts.push(item.at);
    else if (
      ['completed', 'failed', 'cancelled', 'stale_evidence'].includes(
        item.outcome,
      )
    ) {
      const start = starts.pop();
      if (start !== undefined) spans.push({ name, start, end: item.at });
    }
  }
  return spans;
}

/** Replay the old single-clock dataRead pairing only to quantify its overlap
 * on the same samples. Never feed this diagnostic into the exclusive totals.
 * The old tool duration already excluded model waits and direct lookups. */
export function legacyToolOverlap(
  spans: readonly Span[],
  diagnostics: readonly { stage: string; outcome: string; at: number }[],
  from: number,
  to: number,
) {
  const data: Span[] = [];
  let start: number | undefined;
  for (const { stage, outcome, at } of diagnostics) {
    if (stage !== 'data' && stage !== 'validation') continue;
    if (outcome === 'started') start = at;
    else if (start !== undefined) {
      data.push({ name: stage, start, end: at });
      start = undefined;
    }
  }
  const tools = spans.filter(span => span.name.startsWith('tool:'));
  const excluded = spans.filter(
    span => span.name.startsWith('model') || span.name.startsWith('lookup:'),
  );
  return (
    covered(tools, from, to, excluded) -
    covered(tools, from, to, [...excluded, ...data])
  );
}

/** Attribute overlapping wall time once. SQL and write phase breakdowns are
 * nested diagnostics, never additional time on top of the first answer. */
export function firstAnswerTiming(
  spans: readonly Span[],
  from: number,
  to: number,
  outcomeAt: number | undefined,
) {
  const of = (prefix: string) =>
    spans.filter(span => span.name.startsWith(prefix));
  const model = of('model');
  const modelWait = covered(model, from, to);
  const assigned = [...model];
  function take(intervals: Span[]) {
    const duration = covered(intervals, from, to, assigned);
    assigned.push(...intervals);
    return duration;
  }
  const total = to - from;
  const conversationSave = take(of('save:conversation'));
  const toolEventWrite = take(of('save:tool'));
  const lookupValidation = take(of('lookup:'));
  const toolHandling = take(of('handling'));
  const localPreparation = take(of('preparation'));
  const toolRoundTrip = take(of('tool:'));
  const presentation = take(
    outcomeAt !== undefined && outcomeAt >= from
      ? [{ name: 'presentation', start: outcomeAt, end: to }]
      : [],
  );
  const local = (prefix: string) => covered(of(prefix), from, to, model);
  return {
    total,
    modelWait,
    orot: total - modelWait,
    lookupValidation,
    toolRoundTrip,
    toolHandling,
    localPreparation,
    presentation,
    conversationSave,
    toolEventWrite,
    // Unmarked gaps remain unattributed. Do not infer a cause.
    otherLocal: total - covered(assigned, from, to),
    toolWriteAdmission: local('tool_event_write_admission'),
    toolWriteBody: local('tool_event_write_body'),
    toolWriteSettlement: local('tool_event_write_settlement'),
    sqlSchema: local('sql:schema'),
    sqlRead: local('sql:read'),
    sqlWrite: local('sql:write'),
    sqlQueue: local('sql:queue'),
  };
}

/** Times every statement and counts schema statements on the raw connection. */
export function instrumentDatabase(
  database: SqlDatabase,
  trace: Trace,
): SqlDatabase {
  const wrap = (executor: SqlExecutor): SqlExecutor => ({
    ...executor,
    execute: (sql, parameters) =>
      trace.span(
        /^\s*(CREATE|DROP|ALTER)\b/i.test(sql)
          ? 'sql:schema'
          : /^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql)
            ? 'sql:read'
            : 'sql:write',
        () => executor.execute(sql, parameters),
      ),
  });
  return {
    ...database,
    ...wrap(database),
    transaction: operation => {
      const queued = performance.now();
      return database.transaction(tx => {
        trace.spans.push({
          name: 'sql:queue',
          start: queued,
          end: performance.now(),
        });
        return operation({ ...tx, ...wrap(tx) });
      });
    },
  };
}

/** Median and population standard deviation of repeated samples. */
export function spread(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(
    values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length,
  );
  return {
    median: Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(1)),
    sd: Number(sd.toFixed(1)),
  };
}
