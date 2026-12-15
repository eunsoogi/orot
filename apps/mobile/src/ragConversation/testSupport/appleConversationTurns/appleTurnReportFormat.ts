import type { ScenarioSummary } from './appleTurnReport';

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
