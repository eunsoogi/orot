import '../test-support/startupSavedReportAppMocks';
import { act, screen, within } from '@testing-library/react-native';
import { insertMeal, type SqlDatabase } from '@orot/storage';
import { appointment } from '../src/nextVisitQuestions/testSupport/fixtures';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../packages/storage/__tests__/mealStorageSupport';
import { t } from '../src/i18n';
import { openLocalDietRepository } from '../src/diet/localDietRepository';
import { overviewWidgetChoices } from '../src/routes/overview/metricSelection';
import { gate } from '../test-support/deferred';
import { drawn, startupArchive, step } from '../test-support/startupArchiveApp';

// The own reads beside the charts do not answer, or fail; what is drawn comes
// from the snapshot of the charts.
let mockOwnRead = (): Promise<never> => new Promise(() => {});
jest.mock(
  '../src/aiFeatures/integration/dailyReportOverviewEligibility',
  () => ({
    ...jest.requireActual(
      '../src/aiFeatures/integration/dailyReportOverviewEligibility',
    ),
    readCurrentDailyOverviewEligibility: () => mockOwnRead(),
  }),
);
jest.mock('../src/routes/overview/overviewAllHistoryPresence', () => ({
  ...jest.requireActual('../src/routes/overview/overviewAllHistoryPresence'),
  readInitialOverviewAllHistoryAbsence: () => mockOwnRead(),
}));

jest.setTimeout(60_000);

const photos = [photo('meal', 0, hash('1'))];
const meal = () => ({
  ...mealWith('meal', photos),
  occurredAt: new Date().toISOString(),
  menuItems: [food()],
});
const eatToday = (database: SqlDatabase) =>
  insertMeal(database, meal(), photos);
const everyRecord = [
  'encounters',
  'health_observations',
  'manual_history_entries',
  'medication_assertions',
  'medication_definitions',
  'dose_events',
  'symptom_entries',
  'appointments',
  'meal_entries',
  'evidence_spans',
  'source_records',
  'visit_briefs',
];
async function forgetAll(database: SqlDatabase) {
  for (const table of everyRecord)
    await database.execute(`DELETE FROM ${table}`);
}

const everyWidget = [
  'overview-metric-tile-sleep',
  'overview-metric-tile-heartRate',
  'overview-metric-tile-bodyMass',
  'overview-metric-tile-steps',
  'overview-metric-tile-workouts',
  'overview-metric-tile-bloodPressure',
  'overview-metric-tile-possibilities',
  'overview-metric-tile-health-summary',
  'overview-artifact-daily-report',
  'overview-next-visit-panel',
  'overview-artifact-visit-questions',
];

/** What the first frame shows, after which nothing may change on its own. */
const states = {
  value() {
    const energy = screen.getByTestId('overview-meal-energyKcal');
    expect(within(energy).getByText(/300/)).toBeTruthy();
  },
  empty() {
    expect(screen.getByText(t('dailyReport.overview.noRecords'))).toBeTruthy();
  },
};

test.each(['value', 'empty', 'error'] as const)(
  'no widget changes after the first frame while its stored records stay the same: %s',
  async state => {
    const failed = async () => Promise.reject(new Error('Synthetic read'));
    const pending = () => new Promise<never>(() => {});
    mockOwnRead = state === 'error' ? failed : pending;
    const meals = jest
      .spyOn(openLocalDietRepository(), 'loadDay')
      .mockImplementation(mockOwnRead);
    const app = await startupArchive({
      widgets: overviewWidgetChoices,
      visits: state === 'empty' ? [] : [appointment],
      prepare: state === 'empty' ? forgetAll : eatToday,
    });
    jest.useFakeTimers();
    try {
      const { view, pass } = await app.start(undefined);
      states[state === 'empty' ? 'empty' : 'value']();
      expect(everyWidget.filter(id => !screen.queryByTestId(id))).toEqual([]);
      const first = drawn('overview-metric-workoutHeartRate');
      for (const ms of [40, 400, 10_000]) {
        await pass(ms);
        expect(drawn('overview-metric-workoutHeartRate')).toBe(first);
      }
      await view.unmount();
    } finally {
      await app.finish();
      meals.mockRestore();
    }
  },
);

test('an own read with another answer replaces the stored one in one step', async () => {
  const answered = gate();
  const own = meal();
  own.menuItems.push(food());
  const meals = jest
    .spyOn(openLocalDietRepository(), 'loadDay')
    .mockImplementation(async () => {
      await answered.wait;
      return {
        meals: [{ meal: own, photos, menuRecognition: null, deletedAt: null }],
        hasAnyMeal: true,
        datesWithMeals: [],
      };
    });
  const app = await startupArchive({ prepare: eatToday });
  jest.useFakeTimers();
  try {
    const { view, pass } = await app.start(undefined);
    const energy = () =>
      ['300', '600']
        .filter(value =>
          within(screen.getByTestId('overview-meal-energyKcal')).queryByText(
            new RegExp(value),
          ),
        )
        .join();
    const seen = [energy()];
    await act(async () => answered.release());
    for (let ms = 0; ms < 400; ms += step) {
      if (energy() !== seen.at(-1)) seen.push(energy());
      await pass(step);
    }
    expect(seen).toEqual(['300', '600']);
    await view.unmount();
  } finally {
    await app.finish();
    meals.mockRestore();
  }
});
