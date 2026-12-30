import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { loadWorkoutPeriodCohort } from '../src/healthkit/workoutPeriodCohort';
import {
  overviewWidgetChoices,
  saveOverviewWidgetSelection,
} from '../src/routes/overview/metricSelection';
import {
  settleWorkoutAnswer,
  workoutAnswerScope,
} from '../src/routes/overview/overviewWorkoutAnswer';
import { overviewWorkoutReadWindow } from '../src/routes/overview/overviewWorkoutSnapshotRecovery';
import { designHealthObservations } from './designHealthFixtures';

/** What the page with every widget shows besides the route rows. The records are stored by the first start only. */
export async function seedEveryWidget(database: SqlDatabase) {
  const records = createRecordRepository(database);
  await saveOverviewWidgetSelection(records, overviewWidgetChoices);
  if (!(await records.get('health_observation', 'film-steps-1'))) {
    for (const pressure of designHealthObservations(
      new Date(Date.now() - 60_000),
    ))
      await records.put('health_observation', pressure);
    for (const day of [10, 8, 3, 1]) {
      const heart = await records.get(
        'health_observation',
        `synthetic-home-heart-${day}`,
      );
      if (!heart) throw new Error('Synthetic heart reading missing.');
      await records.put('health_observation', {
        ...heart,
        id: `film-steps-${day}`,
        concept: 'step_count',
        endedAt: new Date(
          Date.parse(heart.effectiveAt!) + 10 * 60_000,
        ).toISOString(),
        value: { kind: 'quantity', amount: 4000 + day * 100, unit: 'count' },
      });
    }
  }
  await storeWorkoutAnswer(database);
}

/** The answer of an earlier visit. A Simulator refuses the live read at any time, and a refusal is never stored. */
async function storeWorkoutAnswer(database: SqlDatabase) {
  const { period } = overviewWorkoutReadWindow(undefined, new Date());
  const cohort = await loadWorkoutPeriodCohort(
    createRecordRepository(database),
    period,
    () => true,
  );
  const answered = cohort && {
    answer: {
      scope: workoutAnswerScope(period.fromInclusive, cohort),
      bpm: 128,
    },
    workouts: cohort.map(({ id }) => id),
    database,
  };
  if (!(await settleWorkoutAnswer(database, answered, () => true)))
    throw new Error('Synthetic workout answer missing.');
}
