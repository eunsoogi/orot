import { withoutLegacyDailyCaveat } from './dailyReportVisibleText';
import type { DailyReportOutput } from '@orot/domain';
import type { dailyReportActionCandidates } from './dailyReportActions';
import { t } from '../../i18n';
import { dailyReportSupplementSources } from './dailyReportSupplement';
import {
  type AssessedClaim,
  type MetricClaim,
  dailyReportDayLead,
  dailyReportSimilarClaim,
  dailyReportTomorrowActions,
  mergeSources,
} from './dailyReportDayAssessment';

type Claim = DailyReportOutput['supportedContext'][number];
type Source = Claim['sourceReferences'][number];
const sourceKey = ({ source, recordId }: Source) =>
  JSON.stringify([source, recordId]);
function uniqueClaims<T extends AssessedClaim>(claims: readonly T[]): T[] {
  const result = new Map<string, T>();
  for (const claim of claims) {
    const prior = result.get(claim.text);
    result.set(claim.text, {
      ...(prior ?? claim),
      sourceReferences: mergeSources([...(prior ? [prior] : []), claim]),
      followUpText: prior?.followUpText ?? claim.followUpText,
    });
  }
  return [...result.values()];
}

export function dailyReportMainClaims(
  claims: DailyReportOutput['supportedContext'],
  focused = false,
) {
  const rank = {
    takeaway: 0,
    change: 1,
    similar: 2,
    gap: 3,
    observation: 4,
    follow_up: 5,
  };
  const concise = claims.filter(item => item.focus !== undefined);
  // Readers use the original array identity to retain the observation-only
  // layout and its evidence controls for older, unfocused saved reports.
  if (!focused && !concise.length) return claims;
  return [
    ...concise
      .sort((left, right) => rank[left.focus!] - rank[right.focus!])
      .map(item => {
        const text = withoutLegacyDailyCaveat(item.text);
        return text === item.text ? item : { ...item, text };
      }),
    // Saved Conversation photo, meal and omission lines carry no focus. They
    // stay visible as written, under their own section, after the focus.
    ...claims.filter(item => !item.focus && isSupplementLine(item)),
  ];
}

const isSupplementLine = (claim: Claim) =>
  claim.sourceReferences.length > 0 &&
  claim.sourceReferences.every(ref =>
    dailyReportSupplementSources.has(ref.source),
  );

/** Mark stored claims in place, keeping one copy of reviewed safety prose. */
export function applyDailyReportFocus(
  detail: readonly Claim[],
  main: readonly Claim[],
): Claim[] {
  const keys = (item: Claim) =>
    JSON.stringify([
      item.text,
      [...new Set(item.sourceReferences.map(sourceKey))].sort(),
    ]);
  // Mark a matching detail claim in place (one copy of reviewed prose, stored
  // detail order unchanged), then permute only the primary claims across the
  // slots they occupy so they follow the composer's priority order. The card
  // and the transcript sort by role only, so a stable sort then reproduces the
  // composer order instead of the incidental detail-section order.
  const result = [...detail];
  const slots: number[] = [];
  const ordered: Claim[] = [];
  for (const claim of main) {
    const key = keys(claim);
    const index = result.findIndex(item => !item.focus && keys(item) === key);
    if (index >= 0) {
      result[index] = { ...result[index]!, focus: claim.focus };
      slots.push(index);
      ordered.push(result[index]!);
    } else {
      result.push(claim);
      slots.push(result.length - 1);
      ordered.push(claim);
    }
  }
  slots
    .sort((left, right) => left - right)
    .forEach((slot, position) => (result[slot] = ordered[position]!));
  return result;
}

/** Primary report answers three questions from cited records: does today look
 * like the person's own recent pattern, which signals deserve attention first,
 * and what to try tomorrow. It is bounded (a takeaway and three further signals, two similar metrics,
 * two unjudgeable metrics, three actions); retained detail remains available on
 * demand and is never retrospectively classified. */
export function composeDailyReportFocus(input: {
  priority: readonly Claim[];
  candidates: ReturnType<typeof dailyReportActionCandidates>;
  comparisons: readonly AssessedClaim[];
  similar?: () => readonly (MetricClaim & { baselineDetail?: string })[];
  gaps?: () => readonly MetricClaim[];
  uncompared?: () => readonly MetricClaim[];
  routineObservations?: () => readonly Claim[];
  recordedWorkout?: Claim;
  resolvedSymptom?: Claim;
  measuredSteps?: Claim;
}): Claim[] {
  const { candidates, priority, comparisons } = input;
  const exceptions = candidates.filter(item => item.role === 'exception');
  const grouped: AssessedClaim[] = exceptions.length
    ? [
        {
          text: exceptions
            .map(item =>
              exceptions.length > 1 ? (item.focusText ?? item.text) : item.text,
            )
            .join(' '),
          sourceReferences: mergeSources(exceptions),
          followUpText: exceptions.find(item => item.followUpText)
            ?.followUpText,
        },
      ]
    : [];
  // Source membership alone does not establish that model prose is supported.
  // The primary card uses reviewed and deterministically composed observations.
  // Urgent reviewed guidance stays first, then exceptions, then changes.
  const signals = uniqueClaims([...priority, ...grouped, ...comparisons]).slice(
    0,
    4,
  );
  const rawSimilar = input.similar?.() ?? [];
  const similar = uniqueClaims(rawSimilar).slice(0, 2);
  const gaps = uniqueClaims(input.gaps?.() ?? []).slice(0, 2);
  // A generic visit reminder is not tied to what was observed today; it stays
  // in the reviewed detail section rather than becoming tomorrow's action.
  const reviewed = uniqueClaims(
    candidates.filter(item => item.role === 'follow_up' && !item.scheduleOnly),
  ).map(({ text, sourceReferences }) => ({ text, sourceReferences }));
  const project = (
    claim: Claim,
    focus: NonNullable<Claim['focus']>,
  ): Claim => ({
    text: claim.text,
    sourceReferences: claim.sourceReferences,
    focus,
  });
  // The most important reviewed signal is itself the day's judgement; a quiet
  // day leads with its personal-pattern assessment instead of a value range.
  // Metrics the app never compares with personal history are shown as plain
  // context; they are not described as lacking records.
  const uncompared = uniqueClaims(input.uncompared?.() ?? []).slice(0, 2);
  const plainDay = !signals.length && !similar.length && !gaps.length;

  // A measured sleep duration has no personal comparison here; keep one as
  // neutral context rather than dropping it or calling it usual.
  const routine = uniqueClaims(input.routineObservations?.() ?? []).slice(0, 1);
  // A quiet day without a comparable metric leads with its first observed
  // fact, not a statement about which comparisons the app did not make.
  const workout = input.recordedWorkout;
  const observations = workout
    ? [...uncompared.slice(0, 1), ...routine, workout]
    : [...uncompared, ...routine];
  if (input.measuredSteps) observations.push(input.measuredSteps);
  if (input.resolvedSymptom) observations.push(input.resolvedSymptom);
  const takeaway = plainDay
    ? observations[0]
    : (signals[0] ??
      dailyReportDayLead({ similar, gaps, uncompared, routine }));
  if (!takeaway) return [];
  const context = [...gaps, ...observations].filter(item => item !== takeaway);
  // A quiet day's lead already says which metrics stayed in their recent
  // range and cites them; otherwise they are named once, without values.
  // A single quiet, already-proven comparison supplies actual figures missing
  // from the qualitative lead. Reuse the whole canonical history sentence and
  // its exact citations, never a merged or borrowed set from matching labels.
  const onlyBaseline = rawSimilar.length === 1 ? rawSimilar[0] : undefined;
  const sameDomainDetail =
    !signals.length &&
    !gaps.length &&
    !uncompared.length &&
    !routine.length &&
    !workout &&
    !input.measuredSteps &&
    onlyBaseline?.baselineDetail
      ? [
          {
            text: onlyBaseline.baselineDetail,
            sourceReferences: onlyBaseline.sourceReferences,
          },
        ]
      : [];
  const similarShown = signals.length
    ? dailyReportSimilarClaim(similar)
    : sameDomainDetail;
  const shown = [...signals, ...similarShown, ...context];
  if (plainDay) shown.push(takeaway);
  return [
    project(takeaway, 'takeaway'),
    ...signals.slice(1).map(item => project(item, 'change')),
    ...similarShown.map(item => project(item, 'similar')),
    ...context.map(item => project(item, 'observation')),
    ...dailyReportTomorrowActions({
      reviewed,
      signals,
      similar,
      shown: new Set(shown.map(item => item.text)),
    }).map(item => project(item, 'follow_up')),
  ];
}

export const dailyReportFocusHeading = (focus: NonNullable<Claim['focus']>) =>
  t(`dailyReport.focus.${focus}`);
