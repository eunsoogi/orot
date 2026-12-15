import type { AppleTurnOutcome } from './appleTurnRun';
import type {
  AppleTurnStage,
  BridgeRequestRecord,
} from './appleTurnNativeModule';
import type { HostGeneration } from './appleTurnTransport';

export interface MachineLoad {
  readonly loadAverage: readonly [number, number, number];
  /** Busiest other processes by CPU share, command names only. */
  readonly busiest: readonly {
    readonly command: string;
    readonly cpu: number;
  }[];
}

export interface MeasuredRequest {
  readonly stage: AppleTurnStage;
  readonly method: 'generate' | 'stream';
  readonly tools: readonly string[];
  readonly hasSchema: boolean;
  readonly outcome?: string;
  readonly calledTools?: readonly string[];
  /** Bridge call time: from the app's native call to its reply or last packet. */
  readonly bridgeMs?: number;
  /** One per SDK generation the request started (a tool request's drain included). */
  readonly generations: readonly {
    readonly route: HostGeneration['route'];
    readonly nativeTokens: HostGeneration['nativeTokens'];
    readonly usage?: HostGeneration['usage'];
    readonly firstTokenMs?: number;
    readonly totalMs?: number;
    readonly failure?: string;
  }[];
}

export interface MeasuredTurn {
  readonly scenario: string;
  readonly round: number;
  readonly status: string;
  readonly modelRequests: number;
  readonly bridgeRequests: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly uncachedInputTokens: number;
  readonly outputTokens: number;
  readonly firstVisibleMs?: number;
  readonly firstVisibleKind?: AppleTurnOutcome['firstVisibleKind'];
  readonly finalMs: number;
  /** Request roles in issue order; a tool the model called follows in parentheses. */
  readonly stages: readonly string[];
  readonly requests: readonly MeasuredRequest[];
  readonly loadBefore: MachineLoad;
  readonly loadAfter: MachineLoad;
  /** Closed `feature:stage:outcome` provider diagnostics of the turn. */
  readonly diagnostics: readonly string[];
}

const ms = (from?: number, to?: number) =>
  from === undefined || to === undefined ? undefined : Math.round(to - from);

export function measureTurn(input: {
  scenario: string;
  round: number;
  outcome: AppleTurnOutcome;
  bridge: readonly BridgeRequestRecord[];
  generations: readonly HostGeneration[];
  loadBefore: MachineLoad;
  loadAfter: MachineLoad;
  diagnostics: readonly string[];
}): MeasuredTurn {
  const { outcome, bridge, generations } = input;
  const requests = bridge.map(record => ({
    stage: record.stage,
    method: record.method,
    tools: record.tools,
    hasSchema: record.hasSchema,
    outcome: record.outcome,
    calledTools: record.calledTools,
    bridgeMs: ms(record.startedAt, record.endedAt),
    generations: generations
      .filter(generation => generation.bridgeRequestId === record.requestId)
      .map(generation => ({
        route: generation.route,
        nativeTokens: generation.nativeTokens,
        usage: generation.usage,
        firstTokenMs: ms(generation.startedAt, generation.firstTokenAt),
        totalMs: ms(generation.startedAt, generation.endedAt),
        failure: generation.failure,
      })),
  }));
  const sum = (pick: (usage: NonNullable<HostGeneration['usage']>) => number) =>
    generations.reduce(
      (total, generation) =>
        total + (generation.usage ? pick(generation.usage) : 0),
      0,
    );
  const inputTokens = sum(usage => usage.input);
  const cachedTokens = sum(usage => usage.cached);
  return {
    scenario: input.scenario,
    round: input.round,
    status: outcome.status,
    modelRequests: generations.length,
    bridgeRequests: bridge.length,
    inputTokens,
    cachedTokens,
    uncachedInputTokens: inputTokens - cachedTokens,
    outputTokens: sum(usage => usage.output),
    firstVisibleMs: ms(outcome.startedAt, outcome.firstVisibleAt),
    firstVisibleKind: outcome.firstVisibleKind,
    finalMs: Math.round(outcome.finishedAt - outcome.startedAt),
    stages: bridge.map(record =>
      record.calledTools?.length
        ? `${record.stage}(${record.calledTools.join('+')})`
        : record.stage,
    ),
    requests,
    loadBefore: input.loadBefore,
    loadAfter: input.loadAfter,
    diagnostics: input.diagnostics,
  };
}

export function median(values: readonly (number | undefined)[]) {
  const sorted = values
    .filter((value): value is number => typeof value === 'number')
    .sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

export interface ScenarioSummary {
  readonly scenario: string;
  readonly title: string;
  readonly rounds: number;
  readonly statuses: readonly string[];
  /** How the first visible reply appeared in each round; none for no reply. */
  readonly firstVisibleKinds: readonly string[];
  /** Distinct request sequences seen, with how many rounds took each. */
  readonly paths: readonly {
    readonly stages: string;
    readonly rounds: number;
  }[];
  readonly median: {
    readonly modelRequests?: number;
    readonly bridgeRequests?: number;
    readonly uncachedInputTokens?: number;
    readonly inputTokens?: number;
    readonly cachedTokens?: number;
    readonly outputTokens?: number;
    readonly firstVisibleMs?: number;
    readonly finalMs?: number;
  };
  /** Per request position of the most common path, medians over its rounds. */
  readonly requests: readonly {
    readonly position: number;
    readonly stage: string;
    readonly method: string;
    readonly instructionsTokens?: number;
    readonly promptTokens?: number;
    readonly toolsTokens?: number;
    readonly schemaTokens?: number;
    readonly inputTokens?: number;
    readonly cachedTokens?: number;
    readonly outputTokens?: number;
    readonly firstTokenMs?: number;
    readonly totalMs?: number;
    readonly bridgeMs?: number;
  }[];
}

export function summarize(
  turns: readonly MeasuredTurn[],
  titles: Readonly<Record<string, string>>,
): ScenarioSummary[] {
  const ids = [...new Set(turns.map(turn => turn.scenario))];
  return ids.map(id => {
    const own = turns.filter(turn => turn.scenario === id);
    const counts = new Map<string, number>();
    for (const turn of own) {
      const key = turn.stages.join(' > ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const paths = [...counts]
      .map(([stages, rounds]) => ({ stages, rounds }))
      .sort((a, b) => b.rounds - a.rounds);
    const common = own.filter(
      turn => turn.stages.join(' > ') === paths[0]?.stages,
    );
    const pick = (key: keyof MeasuredTurn) =>
      median(own.map(turn => turn[key] as number | undefined));
    const positions = common[0]?.requests.length ?? 0;
    const requests = Array.from({ length: positions }, (_, position) => {
      const rows = common.map(turn => turn.requests[position]!);
      // A request normally starts one SDK generation; sum when a request started more.
      const total = (
        read: (g: MeasuredRequest['generations'][number]) => number | undefined,
      ) =>
        median(
          rows.map(row =>
            row.generations.length
              ? row.generations.reduce((acc, g) => acc + (read(g) ?? 0), 0)
              : undefined,
          ),
        );
      const first = (
        read: (g: MeasuredRequest['generations'][number]) => number | undefined,
      ) =>
        median(
          rows.map(row =>
            row.generations[0] ? read(row.generations[0]) : undefined,
          ),
        );
      return {
        position: position + 1,
        stage: rows[0]!.stage,
        method: rows[0]!.method,
        instructionsTokens: first(g => g.nativeTokens.instructions),
        promptTokens: first(g => g.nativeTokens.prompt),
        toolsTokens: first(g => g.nativeTokens.tools),
        schemaTokens: first(g => g.nativeTokens.schema),
        inputTokens: total(g => g.usage?.input),
        cachedTokens: total(g => g.usage?.cached),
        outputTokens: total(g => g.usage?.output),
        firstTokenMs: first(g => g.firstTokenMs),
        totalMs: total(g => g.totalMs),
        bridgeMs: median(rows.map(row => row.bridgeMs)),
      };
    });
    return {
      scenario: id,
      title: titles[id] ?? id,
      rounds: own.length,
      statuses: own.map(turn => turn.status),
      firstVisibleKinds: own.map(turn => turn.firstVisibleKind ?? 'none'),
      paths,
      median: {
        modelRequests: pick('modelRequests'),
        bridgeRequests: pick('bridgeRequests'),
        uncachedInputTokens: pick('uncachedInputTokens'),
        inputTokens: pick('inputTokens'),
        cachedTokens: pick('cachedTokens'),
        outputTokens: pick('outputTokens'),
        firstVisibleMs: pick('firstVisibleMs'),
        finalMs: pick('finalMs'),
      },
      requests,
    };
  });
}

const cell = (value: number | string | undefined) =>
  value === undefined ? '—' : String(value);
const seconds = (value: number | undefined) =>
  value === undefined ? '—' : (value / 1000).toFixed(1);

const counted = (values: readonly string[]) =>
  [...new Set(values)]
    .map(
      value =>
        `${value} ${values.filter(item => item === value).length}/${values.length}`,
    )
    .join(', ');
const visibleCount = (summary: ScenarioSummary) => {
  const shown = summary.firstVisibleKinds.filter(
    kind => kind !== 'none',
  ).length;
  return shown === summary.rounds ? '' : ` (${shown}/${summary.rounds})`;
};

/** Markdown tables: one per turn, one per request of each scenario. */
export function formatAppleTurnReport(
  summaries: readonly ScenarioSummary[],
  context: {
    readonly host: Readonly<Record<string, string>>;
    readonly load: {
      readonly min: number;
      readonly median: number;
      readonly max: number;
    };
    readonly busiest: readonly string[];
    readonly rounds: number;
  },
) {
  const lines = [
    '# Apple Intelligence Conversation turns (host)',
    '',
    ...Object.entries(context.host).map(([key, value]) => `- ${key}: ${value}`),
    `- Rounds: ${context.rounds}, scenarios interleaved in each round${context.rounds < 3 ? ' (smoke run: fewer than 3 rounds, not a baseline)' : ''}`,
    `- 1-minute load average during turns: min ${context.load.min.toFixed(1)}, median ${context.load.median.toFixed(1)}, max ${context.load.max.toFixed(1)}`,
    `- Busiest other processes: ${context.busiest.join(', ') || '—'}`,
    '',
    '## Per turn (medians)',
    '',
    '| Scenario | Model requests | Bridge requests | Uncached input | Input | Cached | Output | First visible (s) | Final (s) | First reply shown | Outcomes |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
    ...summaries.map(
      summary =>
        `| ${summary.scenario} | ${cell(summary.median.modelRequests)} | ${cell(summary.median.bridgeRequests)} | ${cell(summary.median.uncachedInputTokens)} | ${cell(summary.median.inputTokens)} | ${cell(summary.median.cachedTokens)} | ${cell(summary.median.outputTokens)} | ${seconds(summary.median.firstVisibleMs)}${visibleCount(summary)} | ${seconds(summary.median.finalMs)} | ${summary.firstVisibleKinds.filter(kind => kind === 'first_reply').length}/${summary.rounds} | ${counted(summary.statuses)} |`,
    ),
  ];
  for (const summary of summaries) {
    lines.push(
      '',
      `## ${summary.scenario}: ${summary.title}`,
      '',
      ...summary.paths.map(
        path =>
          `- Path in ${path.rounds}/${summary.rounds} rounds: ${path.stages || '(no model request)'}`,
      ),
      '',
      '| # | Request | Call | Instructions | Prompt | Tools | Schema | Input | Cached | Output | First token (s) | Total (s) | Bridge (s) |',
      '|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...summary.requests.map(
        row =>
          `| ${row.position} | ${row.stage} | ${row.method} | ${cell(row.instructionsTokens)} | ${cell(row.promptTokens)} | ${cell(row.toolsTokens)} | ${cell(row.schemaTokens)} | ${cell(row.inputTokens)} | ${cell(row.cachedTokens)} | ${cell(row.outputTokens)} | ${seconds(row.firstTokenMs)} | ${seconds(row.totalMs)} | ${seconds(row.bridgeMs)} |`,
      ),
    );
  }
  lines.push(
    '',
    "Instructions, Prompt, Tools and Schema are native token counts of the inputs the bridge passed to the SDK (`SystemLanguageModel.tokenCount`). Input, Cached and Output come from the SDK `usage` of each generation. Total is SDK generation time; a tool request's generation includes the wait for the app's lookup and the discarded continuation. Bridge is the app-visible call time.",
  );
  return lines.join('\n');
}
