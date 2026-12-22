import type {
  EvidenceSearchTool,
  ExecutionConsentPort,
} from '@orot/agent-runtime';
import type { ReportModelFact } from '../dailyReportModelAnalysis';
import type { SelectedAiResolution } from '../provider';
import { prepareDailyReportTaskEvidence } from '../dailyReportTaskEvidence';
import { runDailyReportTask } from '../dailyReportTaskRun';

/** Exercise the production shared graph with a synthetic owned record, not the retired selector. */
export async function runDailyGraphFixture(input: {
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  facts: readonly ReportModelFact[];
  signal: AbortSignal;
  consent: ExecutionConsentPort;
  revalidate?(): Promise<boolean>;
  allowAnalysis?: boolean;
  tools?(
    evidence: NonNullable<ReturnType<typeof prepareDailyReportTaskEvidence>>,
  ): readonly EvidenceSearchTool[];
}) {
  const record = {
    source: 'health_observation',
    recordId: 'synthetic-daily-observation',
    revision: 'synthetic-r1',
    occurrence: { startInclusive: '2035-01-01T03:20:00Z' },
    ingestedAt: '2035-01-01T03:20:00Z',
  };
  const snapshot = { revision: 'synthetic-daily-snapshot', records: [record] };
  const evidence = prepareDailyReportTaskEvidence({
    snapshot,
    facts: input.facts.map(fact => ({
      fact,
      sources: fact.role === 'evidence' ? [record] : [],
    })),
    current: () => !input.signal.aborted,
    reprove: async () =>
      (await (input.revalidate?.() ?? true)) ? snapshot : null,
  });
  if (!evidence) throw new Error('Expected owned synthetic fact.');
  return runDailyReportTask({
    selected: input.selected,
    runId: 'synthetic-daily-graph',
    reportContext: {
      localDate: '2035-01-01',
      timeZone: 'UTC',
      generationCutoff: '2035-01-01T12:00:00Z',
    },
    evidence,
    tools: input.tools?.(evidence) ?? [],
    consent: input.consent,
    signal: input.signal,
    allowAnalysis: () => input.allowAnalysis ?? true,
    current: () => !input.signal.aborted,
  });
}
