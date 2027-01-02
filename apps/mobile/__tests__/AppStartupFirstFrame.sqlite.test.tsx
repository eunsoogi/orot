import '../test-support/startupSavedReportAppMocks';
import { act, screen, within } from '@testing-library/react-native';
import { appointment } from '../src/nextVisitQuestions/testSupport/fixtures';
import { food } from '../../../packages/storage/__tests__/mealStorageSupport';
import { t } from '../src/i18n';
import { openLocalDietRepository } from '../src/diet/localDietRepository';
import { overviewWidgetChoices } from '../src/routes/overview/metricSelection';
import { gate } from '../test-support/deferred';
import { drawn, startupArchive, step } from '../test-support/startupArchiveApp';
import {
  eatToday,
  forgetAll,
  startupMealClock,
  startupMealFixture,
} from '../test-support/startupRecords';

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

const visitQuestions = 'overview-artifact-visit-questions';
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
  visitQuestions,
];
const missing = () => everyWidget.filter(id => !screen.queryByTestId(id));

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
    const clock = startupMealClock();
    const app = await startupArchive({
      now: clock,
      widgets: overviewWidgetChoices,
      visits: state === 'empty' ? [] : [appointment],
      prepare:
        state === 'empty'
          ? forgetAll
          : database => eatToday(database, startupMealFixture(clock)),
    });
    jest.useFakeTimers({ now: clock });
    try {
      const { view, pass } = await app.start(undefined);
      states[state === 'empty' ? 'empty' : 'value']();
      // Questions belong to a visit; the page without one does not offer them.
      const absent = state === 'empty' ? [visitQuestions] : [];
      expect(missing()).toEqual(absent);
      const first = drawn('overview-metric-workoutHeartRate');
      for (const ms of [40, 400, 10_000]) {
        await pass(ms);
        expect(drawn('overview-metric-workoutHeartRate')).toBe(first);
      }
      expect(missing()).toEqual(absent);
      await view.unmount();
    } finally {
      await app.finish();
      meals.mockRestore();
    }
  },
);

test('an own read with another answer replaces the stored one in one step', async () => {
  const answered = gate();
  const clock = startupMealClock();
  const fixture = startupMealFixture(clock);
  const own = {
    ...fixture.meal,
    menuItems: [...fixture.meal.menuItems, food()],
  };
  const meals = jest
    .spyOn(openLocalDietRepository(), 'loadDay')
    .mockImplementation(async () => {
      await answered.wait;
      return {
        meals: [
          {
            meal: own,
            photos: fixture.photos,
            menuRecognition: null,
            deletedAt: null,
          },
        ],
        hasAnyMeal: true,
        datesWithMeals: [],
      };
    });
  const app = await startupArchive({
    now: clock,
    prepare: database => eatToday(database, fixture),
  });
  jest.useFakeTimers({ now: clock });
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
