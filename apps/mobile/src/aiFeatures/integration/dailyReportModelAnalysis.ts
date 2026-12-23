import {
  DailyReportModelResponseSchema,
  type DailyReportModelAnalysis,
} from '@orot/domain';
export type ReportModelAnalysis = DailyReportModelAnalysis;
import type { DailyReportOutput } from '@orot/domain';

export type ReportModelFact = {
  text: string;
  role?: 'evidence' | 'guidance';
  // A deferred optional read can lack usable evidence without renumbering sources.
  unavailableAsEvidence?: true;
  // Owned quote handoff: a still-deferred page or its standalone metadata.
  undeliveredDocumentEvidence?: true;
};
/** Structural checks establish source membership, not medical truth. Conservative
 * lexical/numeric rejection only catches obvious unsupported claims; the UI must
 * still identify generated interpretation and preserve reviewed guidance. */
export function parseReportModelResponse(
  value: unknown,
  facts: readonly ReportModelFact[],
  allowAnalysis: boolean,
) {
  // Validate selection independently: even malformed unsolicited analysis must
  // not prevent reviewed urgent guidance from reaching the saved report.
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => key !== 'indexes' && key !== 'analysis')
  )
    return null;
  const selection = DailyReportModelResponseSchema.shape.indexes.safeParse(
    (value as { indexes?: unknown }).indexes,
  );
  if (!selection.success) return null;
  const validIndexes = (items: readonly number[]) =>
    new Set(items).size === items.length &&
    items.every(
      index =>
        index < facts.length &&
        !facts[index]!.unavailableAsEvidence &&
        !facts[index]!.undeliveredDocumentEvidence,
    );
  if (!validIndexes(selection.data)) return null;
  // A guidance-only result can use the existing first-observation fallback
  // only when that observation was delivered. Keep the older denial fence.
  if (
    !selection.data.some(index => facts[index]?.role !== 'guidance') &&
    (facts.some(fact => fact.unavailableAsEvidence) ||
      facts.find(fact => fact.role !== 'guidance')?.undeliveredDocumentEvidence)
  )
    return null;
  const fallback = {
    indexes: selection.data,
    analysis: [] as ReportModelAnalysis[],
  };
  if (!allowAnalysis) return fallback;
  const parsed = DailyReportModelResponseSchema.safeParse(value);
  if (!parsed.success) return fallback;
  const analysis: ReportModelAnalysis[] = [];

  for (const item of parsed.data.analysis ?? []) {
    if (!validIndexes(item.evidenceIndexes)) return fallback;
    if (item.kind === 'action') {
      if (
        facts[item.guidanceIndex]?.role !== 'guidance' ||
        !item.evidenceIndexes.includes(item.guidanceIndex)
      )
        return fallback;
      analysis.push(item);
      continue;
    }
    if (!item.evidenceIndexes.some(index => facts[index]?.role === 'evidence'))
      return fallback;
    // A number copied from a citation can silently change domain, unit, or
    // time window (for example, bpm into sleep hours). Until model-written
    // claims have a typed quantitative proof, only app-projected facts render
    // numeric values. Drop this item, not other eligible indexed statements.
    if (/\p{Number}/u.test(item.text.normalize('NFKC'))) continue;
    // Reject obvious certainty/treatment directives; this is not a semantic verifier.
    if (
      /https?:|www\.|진단(?:입니다|됩니다|해요)|정상입니다|이상(?:이)?\s*없|문제(?:가)?\s*없|완치|복용(?:량|을).*(?:늘리|줄이|중단)|약(?:을|은).*(?:끊|중단)|you have|diagnosed with|stop taking|double.*dose|no (?:health )?problems/i.test(
        item.text,
      )
    )
      return fallback;
    analysis.push(item);
  }
  return { indexes: parsed.data.indexes, analysis };
}

/** This transient tag keeps reviewed guidance distinct from AI interpretation. */
export type ProjectedReportModelClaim =
  DailyReportOutput['supportedContext'][number] & {
    readonly kind: ReportModelAnalysis['kind'];
  };

/** Map transient model indexes back to exact admitted sources. Generated prose
 * is never a display string: the separately typed renderer owns interpretation. */
export function reportModelClaims(
  analysis: readonly ReportModelAnalysis[],
  facts: readonly {
    text: string;
    sourceReferences: DailyReportOutput['observations'][number]['sourceReferences'];
  }[],
): ProjectedReportModelClaim[] {
  return analysis.map(item => {
    const sourceReferences = new Map(
      item.evidenceIndexes.flatMap(index =>
        facts[index]!.sourceReferences.map(
          ref => [JSON.stringify(ref), ref] as const,
        ),
      ),
    );
    return {
      text:
        item.kind === 'interpretation' ? '' : facts[item.guidanceIndex]!.text,
      section: 'model' as const,
      kind: item.kind,
      sourceReferences: [...sourceReferences.values()],
    };
  });
}

export type ReportModelContext = {
  localDate: string;
  timeZone: string;
  generationCutoff: string;
};
