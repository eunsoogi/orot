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

/** A quiet day's judgement, not a value list or a medical verdict. Similarity
 * is only claimed for metrics whose today median falls inside the same-source
 * observed history; it never means "normal" or "healthy". The same lead names
 * what cannot be judged today (missing history, or metrics the app never
 * compares, including sleep), so in-range values need no separate repetition.
 * Without any comparison the lead names the specific missing record instead;
 * a day with only a sleep duration says that no comparable measurement exists. */
export function dailyReportDayLead(input: {
  similar: readonly MetricClaim[];
  gaps: readonly MetricClaim[];
  uncompared?: readonly MetricClaim[];
  routine?: readonly Claim[];
}): Claim | undefined {
  const { similar, gaps, uncompared = [], routine = [] } = input;
  if (similar.length) {
    const unjudged = names([
      ...uncompared.map(item => item.concept),
      ...(routine.length ? [t('dailyReport.assessment.sleep')] : []),
    ]);
    return {
      text: [
        t('dailyReport.assessment.usual', { similar: metricNames(similar) }),
        gaps.length &&
          t('dailyReport.assessment.limitGap', { missing: metricNames(gaps) }),
        unjudged &&
          t('dailyReport.assessment.limitUncompared', { metrics: unjudged }),
      ]
        .filter(Boolean)
        .join(' '),
      sourceReferences: mergeSources([
        ...similar,
        ...gaps,
        ...uncompared,
        ...routine,
      ]),
    };
  }
  const basis = gaps.length ? gaps : uncompared.length ? uncompared : routine;
  const text = gaps.length
    ? t('dailyReport.assessment.insufficient', { missing: metricNames(gaps) })
    : uncompared.length
      ? t('dailyReport.assessment.uncompared', {
          metrics: metricNames(uncompared),
        })
      : routine.length
        ? t('dailyReport.assessment.noComparableMeasurement')
        : undefined;
  if (!text) return undefined;
  return { text, sourceReferences: mergeSources(basis) };
}

/** Next-day actions in priority order, each tied to a same-day record:
 * reviewed symptom follow-ups, one action per attention signal, building a
 * comparable history, noting the context of an uncompared reading, checking
 * the recorded sleep intervals, then continuing a usual measurement. Bounded to three; no medication or dose change is proposed. */
export function dailyReportTomorrowActions(input: {
  reviewed: readonly Claim[];
  signals: readonly AssessedClaim[];
  similar: readonly MetricClaim[];
  gaps: readonly MetricClaim[];
  uncompared?: readonly MetricClaim[];
  routine?: readonly Claim[];
  shown: ReadonlySet<string>;
}): Claim[] {
  const { reviewed, signals, similar, gaps, shown } = input;
  const { uncompared = [], routine = [] } = input;
  const action = (
    key: 'buildHistory' | 'noteContext' | 'sleepGaps' | 'keepTracking',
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
    ...gaps.slice(0, 1).map(item => action('buildHistory', item)),
    ...uncompared.slice(0, 1).map(item => action('noteContext', item)),
  ];
  // A measured sleep duration gets a check of its own recorded intervals.
  if (routine[0]) actions.push(action('sleepGaps', routine[0]));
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

/** A comparable metric without enough same-source history keeps its observed
 * value and names the specific missing record instead of implying a pattern. */
export const dailyReportGapClaim = (item: MetricClaim): MetricClaim => ({
  ...item,
  text: t('dailyReport.assessment.gap', {
    observation: item.text,
    concept: item.concept,
  }),
});

/** Uncompared readings keep their values and say what they can and cannot
 * show; a sleep duration drops its internal source wording. */
export const dailyReportUncomparedClaim = (item: MetricClaim): MetricClaim => ({
  ...item,
  text: t('dailyReport.assessment.uncomparedMeaning', {
    observation: item.text,
  }),
});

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
