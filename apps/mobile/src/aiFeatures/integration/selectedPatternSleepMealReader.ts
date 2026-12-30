import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import {
  HEALTH_PATTERN_METRICS,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  readHealthPatternMealDays,
  readSelectedPatternMeals,
  type SelectedPatternMeal,
} from '../../healthEvidence/healthContext/healthPatternMealAggregate';
import {
  patternMealSpans,
  selectedMealSleepMetric,
} from '../../healthEvidence/healthContext/healthPatternMealNight';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../healthEvidence/healthContext/healthPatternPairing';
import { readHealthPatternSleepNights } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import {
  mealSide,
  mealSleepAvailability,
  mealSleepReferenceMode,
  pairedMealNights,
} from '../../healthEvidence/healthContext/healthPatternSleepMealCohorts';
import { readSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import { projectSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepSeries';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  mealTimeReference,
  readMealTimeRevision,
} from '../../healthEvidence/mealTimeReceipt';
import { readMealTimeSource } from '../../healthEvidence/mealTimeSource';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { selectedSleepNightReceipt } from './selectedPatternSleepNightReceipt';

const notComparable = { status: 'non-comparable' } as const;
// All meals come from the app's own meal log.
const mealSourceKey = 'orot.meal_entries';
const mealNightScope = 'through-early-morning';

/** Compare the first or last recorded meal time with the sleep of that night.
 * It cites the one meal that set each time and that night's sleep records, and
 * reads neither the menu nor a photo to compute the result. */
export function createSelectedPatternSleepMealReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = selectedMealSleepMetric(plan);
    if (!metric) return notComparable;
    const { window } = scope;
    const { from, to } = validateHealthContextWindow(window);
    if (
      to - from > 57 * 86_400_000 ||
      window.typedHeartRateCategory ||
      window.doseHistory ||
      window.dataAvailableThrough
    )
      return notComparable;

    const memberLimit = selectedPatternMemberLimit(window);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const days = healthContextDays(window);
        const { mealNights } = await readHealthPatternSleepNights(
          tx,
          days,
          window,
        );
        const spans = patternMealSpans(days, mealNights, window.timeZone);
        const mealDays = await readHealthPatternMealDays(tx, spans);
        if (
          !current() ||
          !mealSleepAvailability(
            mealNights,
            mealDays,
            window.timeZone,
            entry => entry === plan,
            memberLimit,
          ).length
        )
          return;
        const pairs = pairedMealNights(plan, mealNights, mealDays);
        const mode = mealSleepReferenceMode(pairs, memberLimit);
        if (!mode) return;
        const evenings = new Set(pairs.map(pair => pair.episode.bedtimeDate));
        const meals = await readSelectedPatternMeals(
          tx,
          spans.filter(span => evenings.has(span.date)),
          mealSide(plan),
        );
        if (!current() || meals.size !== pairs.length) return;
        const operand = await readSelectedPatternSleepOperand(
          tx,
          scope,
          metric,
          new Set(pairs.map(pair => pair.episode.wakeDate)),
          signal,
          mealNightScope,
        );
        return operand?.episodes.length === pairs.length
          ? { operand, meals, mode }
          : undefined;
      },
      patternScopedSelection(plan.id, scope.window, ['sleep', 'meal']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { operand, meals, mode } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      operand.records,
      input,
    );
    if (!evidence) return notComparable;
    const outcome = await projectSelectedPatternSleepOperand(
      operand,
      scope,
      evidence.references,
      evidence.current,
      mode === 'episode'
        ? selectedSleepNightReceipt({
            database,
            owner,
            scope,
            operand,
            evidence,
            snapshot,
            nights: mealNightScope,
          })
        : undefined,
    );
    if (!outcome) return notComparable;
    const exposure = mealSeries(plan, scope, meals, meal =>
      registerMealTime(database, evidence.registry, meal),
    );
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    return {
      status: 'ready',
      registry: evidence.registry,
      reproveSourceOwner: snapshot.reproveSourceOwner,
      reproveScope: snapshot.reproveScope,
      exposure,
      outcome,
    };
  };
}

function mealSeries(
  plan: HealthPatternPlan,
  scope: HealthPatternSeries['scope'],
  meals: ReadonlyMap<string, SelectedPatternMeal>,
  cite: (meal: SelectedPatternMeal) => EvidenceReference,
): HealthPatternSeries {
  return {
    scope,
    metric: plan.exposure,
    projection: HEALTH_PATTERN_PROJECTION[plan.exposure],
    sourceKey: mealSourceKey,
    unit: HEALTH_PATTERN_METRICS[plan.exposure].unit,
    observations: [...meals].map(([date, meal]) => ({
      from: meal.occurredAt,
      through: meal.occurredAt,
      sourceKey: mealSourceKey,
      count: 1,
      nightOf: date,
      references: [cite(meal)],
    })),
  };
}

function registerMealTime(
  database: SqlDatabase,
  registry: LocalEvidenceReferenceRegistry,
  { id, occurredAt }: SelectedPatternMeal,
) {
  const reference = mealTimeReference(id, occurredAt);
  const revision = reference.evidenceRevision!;
  return registry.add({
    reference,
    content: 'App-verified recorded meal time.',
    validate: async signal =>
      !signal.aborted &&
      (await readMealTimeRevision(database, id)) === revision &&
      !signal.aborted,
    readSource: signal =>
      readMealTimeSource(database, { id, revision }, signal),
  });
}
