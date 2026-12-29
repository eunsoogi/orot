import { DailyReportModelResponseSchema } from '@orot/domain';

export type ReportModelFact = {
  text: string;
  role?: 'evidence' | 'guidance';
  // A deferred optional read can lack usable evidence without renumbering sources.
  unavailableAsEvidence?: true;
  // Owned quote handoff: a still-deferred page or its standalone metadata.
  undeliveredDocumentEvidence?: true;
};
/** Structural checks establish source membership, not medical truth. A reply names only
 * the facts it chose. `analysis` belonged to an earlier request: a reply that still
 * contains it is valid, whatever it holds, and it changes nothing. */
export function parseReportModelResponse(
  value: unknown,
  facts: readonly ReportModelFact[],
): { indexes: number[] } | null {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => key !== 'indexes' && key !== 'analysis')
  )
    return null;
  const selection = DailyReportModelResponseSchema.safeParse({
    indexes: (value as { indexes?: unknown }).indexes,
  });
  if (!selection.success) return null;
  const { indexes } = selection.data;
  if (
    new Set(indexes).size !== indexes.length ||
    indexes.some(
      index =>
        index >= facts.length ||
        facts[index]!.unavailableAsEvidence ||
        facts[index]!.undeliveredDocumentEvidence,
    )
  )
    return null;
  // A guidance-only result can use the existing first-observation fallback
  // only when that observation was delivered. Keep the older denial fence.
  if (
    !indexes.some(index => facts[index]?.role !== 'guidance') &&
    (facts.some(fact => fact.unavailableAsEvidence) ||
      facts.find(fact => fact.role !== 'guidance')?.undeliveredDocumentEvidence)
  )
    return null;
  return { indexes };
}

export type ReportModelContext = {
  localDate: string;
  timeZone: string;
  generationCutoff: string;
};
