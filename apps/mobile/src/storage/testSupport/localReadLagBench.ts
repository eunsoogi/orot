import {
  observeDatabaseContention,
  summarizeDatabaseContention,
  type DatabaseTraceEvent,
} from '../databaseContentionTrace';
import {
  openConversationToolLoadStore,
  runSyntheticToolCalls,
} from './conversationToolLoadFixture';

type Store = Awaited<ReturnType<typeof openConversationToolLoadStore>>;
export type BenchRead = Readonly<{
  name: string;
  /** Resolves with the displayed value; any other outcome is a failure. */
  read: (store: Store) => Promise<string>;
  expected: string;
}>;

function percentile(values: readonly number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Measures one synthetic screen-read workload with or without a concurrent
 * synthetic Conversation tool loop. It separates
 * - screen response: request to displayed value, per read;
 * - JS stalls: how late a 4 ms timer fires (event-loop delay), and long tasks;
 * - database time: connection or writer wait versus SQL/callback time.
 * Host SQL runs on Node's JS thread, so SQL time is reported separately and
 * is part of the measured stalls; this is not device SQLCipher evidence.
 */
export async function measureLocalReadLag(options: {
  readonly tools: boolean;
  readonly reads: readonly BenchRead[];
  readonly rounds: number;
  readonly holdReadMs?: number;
  readonly seed?: (store: Store) => Promise<void>;
}): Promise<BenchResult> {
  const store = await openConversationToolLoadStore();
  await options.seed?.(store);
  let sqlMs = 0;
  let statements = 0;
  store.f.observeWorker((_query, elapsed) => {
    sqlMs += elapsed;
    statements++;
  });
  const events: DatabaseTraceEvent[] = [];
  const detach = observeDatabaseContention(event => events.push(event));
  const lags: number[] = [];
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      // 1 ms timer, as in the At a Glance host benchmark (#2775).
      const due = performance.now() + 1;
      await new Promise(resolve => setTimeout(resolve, 1));
      lags.push(Math.max(0, performance.now() - due));
    }
  })();
  const tools = options.tools
    ? runSyntheticToolCalls(store, { holdReadMs: options.holdReadMs ?? 0 })
    : undefined;
  const perScreen = new Map<
    string,
    { ms: number[]; failures: number; statements: number }
  >();
  const started = performance.now();
  let lastResult: BenchResult | undefined;
  try {
    for (let pass = 0; pass < options.rounds; pass++) {
      for (const screen of options.reads) {
        const entry = perScreen.get(screen.name) ?? {
          ms: [],
          failures: 0,
          statements: 0,
        };
        perScreen.set(screen.name, entry);
        const begin = performance.now();
        const before = statements;
        let value: string;
        try {
          value = await screen.read(store);
        } catch {
          value = 'failed';
        }
        entry.ms.push(performance.now() - begin);
        // Includes concurrent tool SQL when tools run; compare without tools.
        entry.statements += statements - before;
        if (value !== screen.expected) entry.failures++;
      }
    }
  } finally {
    const toolCalls = tools?.calls() ?? 0;
    await tools?.stop();
    sampling = false;
    await sampler;
    detach();
    store.f.observeWorker(undefined);
    await store.f.close();
    const elapsedMs = performance.now() - started;
    const db = summarizeDatabaseContention(events);
    // Assigned in finally so a failed read still reports its numbers.
    lastResult = {
      tools: options.tools,
      toolCalls,
      elapsedMs: round(elapsedMs),
      screens: Object.fromEntries(
        [...perScreen].map(([name, { ms, failures, statements: sql }]) => [
          name,
          {
            reads: ms.length,
            failures,
            sqlPerRead: round(sql / Math.max(1, ms.length)),
            p50Ms: round(percentile(ms, 0.5)),
            p95Ms: round(percentile(ms, 0.95)),
            maxMs: round(Math.max(0, ...ms)),
          },
        ]),
      ),
      eventLoop: {
        samples: lags.length,
        p95LagMs: round(percentile(lags, 0.95)),
        maxLagMs: round(Math.max(0, ...lags)),
        sumLagMs: round(lags.reduce((a, b) => a + b, 0)),
        longTasksOver50Ms: lags.filter(lag => lag > 50).length,
      },
      database: {
        hostSqlMs: round(sqlMs),
        hostStatements: statements,
        readStatements: db.counts.read,
        writeStatements: db.counts.write,
        transactions: db.counts.transaction,
        readerOpens: db.counts.open,
        readAdmissionWaitMs: db.admissionWaitMs.read,
        transactionAdmissionWaitMs: db.admissionWaitMs.transaction,
        writerSettlementWaitMs: db.runMs.wait,
        writerSettlementWaits: db.counts.wait,
        displayRefusals: db.displayRefusals,
        displayRetirements: db.displayRetirements,
      },
    };
  }
  return lastResult!;
}

type ScreenNumbers = {
  reads: number;
  failures: number;
  sqlPerRead: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
};
type BenchResult = {
  tools: boolean;
  toolCalls: number;
  elapsedMs: number;
  screens: Record<string, ScreenNumbers>;
  eventLoop: {
    samples: number;
    p95LagMs: number;
    maxLagMs: number;
    sumLagMs: number;
    longTasksOver50Ms: number;
  };
  database: Record<
    | 'hostSqlMs'
    | 'hostStatements'
    | 'readStatements'
    | 'writeStatements'
    | 'transactions'
    | 'readerOpens'
    | 'readAdmissionWaitMs'
    | 'transactionAdmissionWaitMs'
    | 'writerSettlementWaitMs'
    | 'writerSettlementWaits'
    | 'displayRefusals'
    | 'displayRetirements',
    number
  >;
};
