import type { DailyReportOutput } from '@orot/domain';
import type { dailyReportActionCandidates } from './dailyReportActions';
import { t } from '../../i18n';
import {
  type AssessedClaim,
  type MetricClaim,
  dailyReportDayLead,
  dailyReportGapClaim,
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
  return focused || concise.length
    ? concise.sort((left, right) => rank[left.focus!] - rank[right.focus!])
    : claims;
}

/** Mark unchanged stored claims in place; keep one copy of reviewed safety prose. */
export function applyDailyReportFocus(
  detail: readonly Claim[],
  main: readonly Claim[],
): Claim[] {
  const keys = (item: Claim) =>
    JSON.stringify([
      item.text,
      [...new Set(item.sourceReferences.map(sourceKey))].sort(),
    ]);
  const result = [...detail];
  for (const claim of main) {
    const key = keys(claim);
    const index = result.findIndex(item => !item.focus && keys(item) === key);
    if (index >= 0) result[index] = { ...result[index]!, focus: claim.focus };
    else result.push(claim);
  }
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
  similar?: () => readonly MetricClaim[];
  gaps?: () => readonly MetricClaim[];
  routineObservations?: () => readonly Claim[];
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
  const similar = uniqueClaims(input.similar?.() ?? []).slice(0, 2);
  const measured = uniqueClaims(input.gaps?.() ?? []).slice(0, 2);
  // When the lead already says the day cannot be judged, the gap section keeps
  // only the observed values instead of repeating the missing record.
  const gaps =
    signals.length || similar.length
      ? measured.map(dailyReportGapClaim)
      : measured;
  const reviewed = uniqueClaims(
    candidates.filter(item => item.role === 'follow_up'),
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
  const takeaway = signals[0] ?? dailyReportDayLead({ similar, gaps });
  if (!takeaway) {
    // Only an uncomparable routine fact (for example a sleep duration) exists:
    // keep it as a short sourced takeaway without inventing a comparison.
    const routine = uniqueClaims(input.routineObservations?.() ?? [])[0];
    if (!routine) return [];
    return [
      project(routine, 'takeaway'),
      ...reviewed
        .filter(item => item.text !== routine.text)
        .slice(0, 3)
        .map(item => project(item, 'follow_up')),
    ];
  }
  // A measured sleep duration has no personal comparison here; keep one as
  // neutral context rather than dropping it or calling it usual.
  const context = uniqueClaims(input.routineObservations?.() ?? []).slice(0, 1);
  const shown = [...signals, ...similar, ...gaps, ...context];
  return [
    project(takeaway, 'takeaway'),
    ...signals.slice(1).map(item => project(item, 'change')),
    ...similar.map(item => project(item, 'similar')),
    ...gaps.map(item => project(item, 'gap')),
    ...context.map(item => project(item, 'observation')),
    ...dailyReportTomorrowActions({
      reviewed,
      signals,
      similar,
      gaps: measured,
      shown: new Set(shown.map(item => item.text)),
    }).map(item => project(item, 'follow_up')),
  ];
}

export const dailyReportFocusHeading = (focus: NonNullable<Claim['focus']>) =>
  t(`dailyReport.focus.${focus}`);
