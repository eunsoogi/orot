import type { DailyReportOutput } from '@orot/domain';
import { t } from '../../i18n';
import { visibleValue } from './evidenceSourceValues';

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

const pressure = () =>
  ['blood_pressure_systolic', 'blood_pressure_diastolic'].map(id =>
    visibleValue(id, 'concept'),
  );

/** Systolic and diastolic readings that share one judgement are one blood
 * pressure measurement to the reader; name them once. When only one of them
 * is in a group (the other was judged differently), keep its own name. */
const names = (concepts: readonly string[]) => {
  const [systolic, diastolic] = pressure();
  const both = concepts.includes(systolic!) && concepts.includes(diastolic!);
  return [
    ...new Set(
      concepts.map(concept =>
        both && (concept === systolic || concept === diastolic)
          ? t('dailyReport.assessment.bloodPressure')
          : concept,
      ),
    ),
  ].join(', ');
};
const metricNames = (items: readonly MetricClaim[]) =>
  names(items.map(item => item.concept));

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
    text: t('dailyReport.assessment.usual', { similar: metricNames(similar) }),
    sourceReferences: mergeSources(similar),
  };
}

/** Reviewed actions and evidence-supported follow-ups, bounded to three. */
export function dailyReportTomorrowActions(input: {
  reviewed: readonly Claim[];
  signals: readonly AssessedClaim[];
  similar: readonly MetricClaim[];
  shown: ReadonlySet<string>;
}): Claim[] {
  const { reviewed, signals, similar, shown } = input;
  const action = (
    key: 'keepTracking',
    item: Claim & { concept?: string },
  ): Claim => ({
    text: t(`dailyReport.tomorrow.${key}` as const, {
      concept: item.concept ?? '',
    }),
    sourceReferences: item.sourceReferences,
  });
  const actions: Claim[] = [
    ...reviewed,
    ...signals.flatMap(item =>
      item.followUpText
        ? [{ text: item.followUpText, sourceReferences: item.sourceReferences }]
        : [],
    ),
  ];
  // Systolic and diastolic judged alike continue as one blood pressure
  // measurement; a single one keeps its own name.
  const first = similar[0];
  if (first) {
    const group = pressure().includes(first.concept)
      ? similar.filter(item => pressure().includes(item.concept))
      : [first];
    actions.push(
      action('keepTracking', {
        ...first,
        concept: metricNames(group),
        sourceReferences: mergeSources(group),
      }),
    );
  }
  const seen = new Set(shown);
  return actions
    .filter(item => {
      if (seen.has(item.text)) return false;
      seen.add(item.text);
      return true;
    })
    .slice(0, 3);
}

/** On a day with attention signals, metrics within their recent same-source
 * range are named once, without restating each unremarkable value. */
export const dailyReportSimilarClaim = (
  similar: readonly MetricClaim[],
): Claim[] =>
  similar.length
    ? [
        {
          text: t('dailyReport.assessment.similarBrief', {
            similar: metricNames(similar),
          }),
          sourceReferences: mergeSources(similar),
        },
      ]
    : [];
