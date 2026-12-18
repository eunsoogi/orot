import type { DailyReportOutput } from '@orot/domain';

type Claim = DailyReportOutput['supportedContext'][number];
type Source = Claim['sourceReferences'][number];

/** A primary-card candidate. `followUpText` is a reviewed, safe next-day
 * observation or record tied to the same evidence; it never changes care. */
export type AssessedClaim = Claim & {
  followUpText?: string;
  /** Canonical stored concept of a compatible personal measurement comparison. */
  comparisonConcept?: string;
};
/** A same-source metric that today's records can (similar) or cannot (gap)
 * place against the person's own recent observations. */
export type MetricClaim = Claim & { concept: string };

const sourceKey = ({ source, recordId }: Source) =>
  JSON.stringify([source, recordId]);

export const mergeSources = (claims: readonly Claim[]) => [
  ...new Map(
    claims.flatMap(item =>
      item.sourceReferences.map(ref => [sourceKey(ref), ref] as const),
    ),
  ).values(),
];

/** Prefer one distinct comparison per metric family before repeating a family.
 * This orders whole cited claims: it never merges separate measurements or
 * ranks clinical risk by the size of unrelated numerical differences. */
export function prioritizeDailyReportComparisonFamilies<
  T extends AssessedClaim,
>(signals: readonly T[]): T[] {
  const first: T[] = [];
  const repeated: T[] = [];
  const seen = new Set<string>();
  for (const claim of signals) {
    const concept = claim.comparisonConcept?.replaceAll(' ', '_');
    // Legacy aliases share a display slot, not a numerical comparator.
    const family =
      concept === 'weight'
        ? 'body_mass'
        : concept === 'blood_pressure_systolic' ||
            concept === 'blood_pressure_diastolic'
          ? 'blood_pressure'
          : concept;
    if (family && seen.has(family)) repeated.push(claim);
    else {
      first.push(claim);
      if (family) seen.add(family);
    }
  }
  return [...first, ...repeated];
}

/** Compare only when same-source history supports it; otherwise lead with an observed fact. */
export function dailyReportDayLead(input: {
  similar: readonly MetricClaim[];
  gaps: readonly MetricClaim[];
  uncompared?: readonly MetricClaim[];
  routine?: readonly Claim[];
}): Claim | undefined {
  const { similar, gaps, uncompared = [], routine = [] } = input;
  if (!similar.length) return gaps[0] ?? uncompared[0] ?? routine[0];
  return {
    text: similar.map(item => item.text).join(' '),
    sourceReferences: mergeSources(similar),
  };
}

/** Keep at most two primary actions without trimming their cited observations. */
export function dailyReportTomorrowActions(input: {
  reviewed: readonly Claim[];
  signals: readonly AssessedClaim[];
  shown: ReadonlySet<string>;
}): Claim[] {
  const { reviewed, signals, shown } = input;
  const actions: Claim[] = [
    ...reviewed,
    ...signals.flatMap(item =>
      item.followUpText
        ? [{ text: item.followUpText, sourceReferences: item.sourceReferences }]
        : [],
    ),
  ];
  // A quiet metric is not itself a reason to ask for another measurement.
  const seen = new Set(shown);
  return actions
    .filter(item => {
      if (seen.has(item.text)) return false;
      seen.add(item.text);
      return true;
    })
    .slice(0, 2);
}

/** Keep each comparison's exact evidence and measured value, not a generic
 * grouped verdict that hides the measurement or pairs independent readings. */
export const dailyReportSimilarClaim = (
  similar: readonly MetricClaim[],
): Claim[] =>
  similar.map(({ text, sourceReferences }) => ({ text, sourceReferences }));
