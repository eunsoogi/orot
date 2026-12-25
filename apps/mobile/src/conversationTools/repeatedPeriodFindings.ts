import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { materialValues } from '../aiFeatures/integration/materialValues';

/** Values that follow from the requested period, not from what it contains. */
const periodKeys: ReadonlySet<string> = new Set([
  'period',
  'calendarDays',
  'partialDates',
  'missingCalendarDays',
  'recordCoverage',
  'meanCovers',
  'comparison',
  'comparisonDates',
  'limitations',
  'statisticSemantics',
  'detailRowsOmitted',
  'fromInclusive',
  'toExclusive',
  'fromDate',
  'toDate',
  'toDateExclusive',
  'eligibleDays',
]);

/** The facts of one period result, without the period itself. */
function periodFacts(shown: string): string {
  const content = materialValues(shown);
  const start = content.indexOf('{');
  try {
    const kind = content.slice(0, start);
    return (
      kind +
      JSON.stringify(JSON.parse(content.slice(start)), (key, value) =>
        periodKeys.has(key)
          ? undefined
          : key === 'thresholdDays'
            ? value?.matchingDays
            : value,
      )
    );
  } catch {
    return content;
  }
}

/** Every requested period is its own receipt, even when it holds nothing or the same
 * records as an earlier one. State that in the coverage, so asking for ever new
 * periods does not look like progress. Local to one run; no record text leaves here. */
export function withRepeatedPeriods(
  tool: EvidenceSearchTool,
): EvidenceSearchTool {
  let run: string | undefined;
  let seen = new Set<string>();
  return {
    ...tool,
    async search(request, runtime) {
      const batch = await tool.search(request, runtime);
      if ('status' in batch || !batch.items.length) return batch;
      if (run !== request.operationRunId) {
        run = request.operationRunId;
        seen = new Set();
      }
      const facts = batch.items.map(item => periodFacts(item.content));
      const repeated = facts.every(fact => seen.has(fact));
      for (const fact of facts) seen.add(fact);
      return repeated
        ? ({
            ...batch,
            coverage: batch.coverage.map(coverage => ({
              ...coverage,
              noNewFindings: true as const,
            })),
          } satisfies EvidenceBatch)
        : batch;
    },
  };
}
