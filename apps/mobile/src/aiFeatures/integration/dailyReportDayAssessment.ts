import type { DailyReportOutput } from '@orot/domain';
import { t } from '../../i18n';

type Claim = DailyReportOutput['supportedContext'][number];
type Source = Claim['sourceReferences'][number];

/** A primary-card candidate. `followUpText` is a reviewed, safe next-day
 * observation or record tied to the same evidence; it never changes care. */
export type AssessedClaim = Claim & { followUpText?: string };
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

const names = (items: readonly MetricClaim[]) =>
  [...new Set(items.map(item => item.concept))].join(', ');

/** A quiet day's judgement, not a value list or a medical verdict. Similarity
 * is only claimed for metrics whose today median falls inside the same-source
 * observed history; it never means "normal" or "healthy". Without such a
 * comparison the lead names the specific missing record instead. */
export function dailyReportDayLead(input: {
  similar: readonly MetricClaim[];
  gaps: readonly MetricClaim[];
}): Claim | undefined {
  const { similar, gaps } = input;
  const text = similar.length
    ? t('dailyReport.assessment.usual', { similar: names(similar) })
    : gaps.length
      ? t('dailyReport.assessment.insufficient', { missing: names(gaps) })
      : undefined;
  if (!text) return undefined;
  return {
    text,
    sourceReferences: mergeSources(similar.length ? similar : gaps),
  };
}

/** Next-day actions in priority order: reviewed symptom/visit follow-ups,
 * then one action per attention signal, then building a comparable history.
 * A routine day gets one continuation step. Bounded to three; no medication
 * or dose change is ever proposed here. */
export function dailyReportTomorrowActions(input: {
  reviewed: readonly Claim[];
  signals: readonly AssessedClaim[];
  similar: readonly MetricClaim[];
  gaps: readonly MetricClaim[];
  shown: ReadonlySet<string>;
}): Claim[] {
  const { reviewed, signals, similar, gaps, shown } = input;
  const actions: Claim[] = [
    ...reviewed,
    ...signals.flatMap(item =>
      item.followUpText
        ? [{ text: item.followUpText, sourceReferences: item.sourceReferences }]
        : [],
    ),
    ...gaps.slice(0, 1).map(item => ({
      text: t('dailyReport.tomorrow.buildHistory', { concept: item.concept }),
      sourceReferences: item.sourceReferences,
    })),
  ];
  if (!actions.length && similar[0])
    actions.push({
      text: t('dailyReport.tomorrow.keepTracking', {
        concept: similar[0].concept,
      }),
      sourceReferences: similar[0].sourceReferences,
    });
  const seen = new Set(shown);
  return actions
    .filter(item => {
      if (seen.has(item.text)) return false;
      seen.add(item.text);
      return true;
    })
    .slice(0, 3);
}

/** A comparable metric without enough same-source history keeps its observed
 * value and names the specific missing record instead of implying a pattern. */
export const dailyReportGapClaim = (item: MetricClaim): MetricClaim => ({
  ...item,
  text: t('dailyReport.assessment.gap', {
    observation: item.text,
    concept: item.concept,
  }),
});
