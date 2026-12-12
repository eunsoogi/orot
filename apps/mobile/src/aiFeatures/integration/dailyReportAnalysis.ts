import { measuredDailyStepInterval } from './measuredDailyStepInterval';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { isRecordedWorkout } from '../../healthEvidence/healthContext/dailyReportBehaviorHistory';
import { baselineMeasurement } from '../../healthEvidence/healthContext/dailyReportBaseline';
import {
  type DailyReportOutput,
  type DailyReportSourceRecord,
} from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import { dailyReportGuidance } from './dailyReportGuidance';
import { dailyReportActionCandidates } from './dailyReportActions';
import {
  applyDailyReportFocus,
  composeDailyReportFocus,
} from './dailyReportFocus';
import { dailyReportSynthesis } from './dailyReportSynthesis';
import type { ProjectedReportModelClaim } from './dailyReportModelAnalysis';
import { t } from '../../i18n';
import { renderTypedDailyReportClaims } from './typedDailyReportInterpretation';
type Claim = DailyReportOutput['supportedContext'][number];

/** Compose reviewed claims, not new clinical assertions. Safety guidance is always
 * first, independent of model selection. Keep reviewed actions in their own
 * sections. A duplicate AI choice can reference other evidence, but it must
 * never change the reviewed claim's citations. */
export function dailyReportAnalysis(
  values: readonly LocalHealthEvidenceRecord[],
  sources: readonly DailyReportSourceRecord[],
  selected: readonly number[],
  history: readonly (Claim & {
    materialComparison?: boolean;
    focusSourceReferences?: Claim['sourceReferences'];
    focusText?: string;
    followUpText?: string;
    concept?: string;
    routineObservation?: true;
  })[],
  plans: readonly Claim[],
  generated: readonly ProjectedReportModelClaim[] = [],
  sleep: readonly (Claim & {
    materialConflict?: true;
    routineObservation?: true;
    focusText?: string;
    followUpText?: string;
  })[] = [],
  calendar?: DailyReportCalendarWindow,
): Claim[] {
  const section = (
    items: readonly Claim[],
    name: NonNullable<Claim['section']>,
  ) =>
    items.map(({ text, sourceReferences }) => ({
      text,
      sourceReferences,
      section: name,
    }));
  const priority = dailyReportGuidance(values, sources);
  const candidates = dailyReportActionCandidates(values, sources);
  const actions = candidates.map(({ text, sourceReferences }) => ({
    text,
    sourceReferences,
  }));
  const reviewed = new Set([...priority, ...actions].map(item => item.text));
  const modelSelected = generated.filter(
    item => item.kind === 'action' && reviewed.has(item.text),
  );
  const reviewedSection = (
    items: readonly Claim[],
    name: 'priority' | 'actions',
  ) =>
    section(items, name).flatMap(claim => {
      const key = (ref: Claim['sourceReferences'][number]) =>
        JSON.stringify([ref.source, ref.recordId]);
      const authority = new Set(claim.sourceReferences.map(key));
      const extra = new Map(
        modelSelected
          .filter(item => item.text === claim.text)
          .flatMap(item => item.sourceReferences)
          .map(ref => [key(ref), ref] as const)
          .filter(([identity]) => !authority.has(identity)),
      );
      return extra.size
        ? [
            claim,
            {
              text: t('dailyReport.analysis.modelActionEvidence'),
              sourceReferences: [...extra.values()],
              section: 'model' as const,
            },
          ]
        : [claim];
    });
  // Count distinct validated workout records already in this snapshot. No
  // step total, historical day, plan, or absence is a workout observation.
  const workouts = new Map<string, Claim['sourceReferences'][number]>();
  values.forEach((value, index) => {
    if (!isRecordedWorkout(value)) return;
    const source = sources[index];
    if (source?.source !== value.kind || source.recordId !== value.record.id)
      throw new Error('Workout source snapshot mismatch.');
    workouts.set(source.recordId, {
      source: source.source,
      recordId: source.recordId,
    });
  });
  const recorded = workouts.size
    ? [
        {
          text: t('dailyReport.activity.recordedWorkout', {
            count: workouts.size,
          }),
          sourceReferences: [...workouts.values()],
        },
      ]
    : [];
  const sameSource = (left: Claim, right: Claim) =>
    left.sourceReferences.some(ref =>
      right.sourceReferences.some(
        prior => prior.source === ref.source && prior.recordId === ref.recordId,
      ),
    );
  // Today's comparable point readings that no personal-baseline fact covers
  // cannot be placed against the person's pattern; they become named gaps.
  const routineMeasurements = () =>
    dailyReportSynthesis(values, sources, [], 'routine').filter(
      observation => !history.some(item => sameSource(item, observation)),
    );
  const similar = () =>
    history.flatMap(item =>
      item.routineObservation && item.focusText && item.concept
        ? [
            {
              text: item.focusText,
              baselineDetail: item.text,
              sourceReferences: item.sourceReferences,
              concept: item.concept,
            },
          ]
        : [],
    );
  // Only metrics the personal baseline supports can lack comparable history.
  // Other point readings (for example heart rate) are never compared, so a
  // same-source history must not be reported as missing.
  const supported = (item: Claim) =>
    item.sourceReferences.every(ref =>
      values.some(
        value =>
          value.kind === ref.source &&
          value.record.id === ref.recordId &&
          baselineMeasurement(value),
      ),
    );
  const metrics = (comparable: boolean) => () =>
    routineMeasurements().flatMap(item =>
      item.concept && supported(item) === comparable
        ? [{ ...item, concept: item.concept }]
        : [],
    );
  const gaps = metrics(true);
  const uncompared = metrics(false);
  // Without a comparable metric, a measured sleep duration may still lead.
  // The primary card uses the sleep fact's plain wording, with its follow-up.
  const sleepFocus = (kind: 'routineObservation' | 'materialConflict') =>
    sleep
      .filter(item => item[kind])
      .map(item => ({
        text: item.focusText ?? item.text,
        sourceReferences: item.sourceReferences,
        followUpText: item.followUpText,
      }));
  const routineObservations = () => sleepFocus('routineObservation');
  return applyDailyReportFocus(
    [
      ...reviewedSection(priority, 'priority'),
      ...section([...recorded, ...sleep], 'patterns'),
      ...section(
        renderTypedDailyReportClaims(
          generated,
          values,
          calendar?.dataWindow,
        ).filter(item => item.kind !== 'action' || !reviewed.has(item.text)),
        'model',
      ),
      ...reviewedSection(actions, 'actions'),
      ...section(history, 'history'),
      // A reading that a personal-history fact already compares is not
      // repeated as a bare value in the detail sections.
      ...section(
        dailyReportSynthesis(values, sources, selected).filter(
          observation =>
            !history.some(
              item => item.concept && sameSource(item, observation),
            ),
        ),
        'patterns',
      ),
      ...section(plans, 'plans'),
    ],
    composeDailyReportFocus({
      priority,
      candidates,
      comparisons: [
        // Same-source awake/asleep overlap is an observed contradiction,
        // unlike an ordinary sleep duration or an unreadable stage.
        ...sleepFocus('materialConflict'),
        ...history.flatMap(item =>
          item.materialComparison && item.focusText
            ? [
                {
                  text: item.focusText,
                  sourceReferences:
                    item.focusSourceReferences ?? item.sourceReferences,
                  followUpText: item.followUpText,
                },
              ]
            : [],
        ),
        ...dailyReportSynthesis(values, sources, selected, true),
      ],
      similar,
      gaps,
      uncompared,
      routineObservations,
      recordedWorkout: recorded[0],
      measuredSteps:
        calendar && measuredDailyStepInterval(values, sources, calendar),
    }),
  );
}
/** Reviewed guidance owns its own section, even if the model picks it as a highlight. */
export function reportObservations(
  facts: readonly (DailyReportOutput['observations'][number] & {
    role?: 'guidance' | 'evidence';
  })[],
  required: readonly number[],
  selected: readonly number[],
): DailyReportOutput['observations'] {
  const chosen = [...new Set([...required, ...selected])].filter(
    index => facts[index] && facts[index].role !== 'guidance',
  );
  if (!chosen.length) {
    const firstEvidence = facts.findIndex(fact => fact.role !== 'guidance');
    if (firstEvidence !== -1) chosen.push(firstEvidence);
  }
  return chosen.slice(0, 8).map(index => ({
    text: facts[index]!.text,
    sourceReferences: facts[index]!.sourceReferences,
  }));
}
