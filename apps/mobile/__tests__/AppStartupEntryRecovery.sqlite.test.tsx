import '../test-support/startupSavedReportAppMocks';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import App from '../App';
import { createAppointmentStore } from '../test-support/appointmentStore';
import { t } from '../src/i18n';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { startupSplashCeilingMs } from '../src/appEntry/StartupOverviewCanonicalEntry';
import { rootURLBridge } from '../src/appEntry/rootURLBridge';
import { dailyReportConversationIntentStore } from '../src/aiFeatures/integration/dailyReportConversationIntentStore';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import { readSelectedOverviewProjection } from '../src/routes/overview/selectedOverviewSnapshot';
import { useOverviewMetrics } from '../src/routes/overview/useOverviewMetrics';
import { installOverviewNativeSceneFixture } from '../src/routes/overview/testSupport/overviewNativeSceneFixture';
import { seedStartupSavedReport } from '../src/routes/overview/testSupport/startupSavedReportSeed';
import * as secure from '../src/storage/secureDatabase';

/* The configured App over a seeded synthetic archive (the same encrypted
 * database shape a cold launch reads: a saved assistant appearance row and a
 * saved report). These cases separate a startup inbox lane (root URL, Daily
 * Summary reminder, reply) that cannot be checked from a real assistant
 * settings load failure. Stored rows are never reset or rewritten here. No
 * device, Simulator, model call or real health data takes part. */

jest.setTimeout(60_000);

type Phase = Extract<AppStateStatus, 'active' | 'inactive' | 'background'>;
let lifecycle: ((phase: AppStateStatus) => void)[] = [];
const previousPhase = AppState.currentState;
const peek = jest.mocked(rootURLBridge.peek);
const dismissals = dailyReportConversationIntentStore.retryDismissals;

async function move(...phases: Phase[]) {
  for (const phase of phases)
    await act(async () => {
      AppState.currentState = phase;
      lifecycle.forEach(listener => listener(phase));
    });
}

const settingsError = () =>
  screen.queryByText(t('assistantAppearance.loadError'));
const recovery = () => screen.queryByTestId('startup-recovery-surface');
const splash = () => screen.queryByTestId('startup-surface');

let finish: (() => Promise<void>) | undefined;

beforeEach(() => {
  lifecycle = [];
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    lifecycle.push(listener);
    return {
      remove: () => {
        lifecycle = lifecycle.filter(entry => entry !== listener);
      },
    };
  });
  peek.mockReset();
  peek.mockResolvedValue(null);
});

afterEach(async () => {
  await finish?.();
  finish = undefined;
  dailyReportConversationIntentStore.retryDismissals = dismissals;
  AppState.currentState = previousPhase;
});

async function launch(phase: Phase) {
  // The seeder records an explicit synthetic generation before the App exists.
  AppState.currentState = 'active';
  const scene = installOverviewNativeSceneFixture();
  const controller = new AbortController();
  const seeded = await seedStartupSavedReport('possibility', controller.signal);
  const { database } = seeded;
  jest.mocked(secure.openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(secure.isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  const load = jest.mocked(appearanceStore.load);
  load.mockReset();
  // The stored appearance row loads normally in every case below.
  load.mockImplementation(async configured => {
    configured?.(database as SqlDatabase);
    return { avatar: 'neutral', name: null };
  });
  await saveOverviewWidgetSelection(createRecordRepository(database), [
    'sleep',
    'steps',
    'health-summary',
  ]);
  const snapshot = await readSelectedOverviewProjection(database, new Date());
  jest.mocked(useOverviewMetrics).mockReturnValue({
    selection: snapshot.selection,
    ...(snapshot.widgets ? { widgets: snapshot.widgets } : {}),
    metrics: snapshot.chart.metrics,
    quantityTruncated: snapshot.chart.quantityTruncated,
    workoutRead: { status: 'reading' as const },
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });
  const appointments = createAppointmentStore([]);
  AppState.currentState = phase;
  const view = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
    />,
  );
  finish = async () => {
    await view.unmount();
    controller.abort();
    seeded.close();
    scene.restore();
  };
  return { load };
}

const failures = {
  // The native root URL inbox read rejects.
  'root URL inbox': () => peek.mockRejectedValue(new Error('synthetic inbox')),
  // The protected Daily Summary dismissal store is not readable yet.
  'Daily Summary reminder store': () => {
    dailyReportConversationIntentStore.retryDismissals = async () => {
      throw new Error('synthetic protected store');
    };
  },
} as const;

test.each(Object.keys(failures) as (keyof typeof failures)[])(
  'after a background launch lifts the splash, a later %s failure never covers the shown app',
  async name => {
    const { load } = await launch('background');
    // No startup lane can report while the app is in the background, so only
    // the first-display ceiling lifts the splash over the retained scene.
    await act(
      () => new Promise(done => setTimeout(done, startupSplashCeilingMs + 500)),
    );
    expect(splash()).toBeNull();
    failures[name]();
    await move('inactive', 'active');
    await act(() => new Promise(done => setTimeout(done, 500)));
    expect(recovery()).toBeNull();
    expect(settingsError()).toBeNull();
    expect(screen.getByTestId('startup-retained-scene')).not.toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
    // The stored assistant settings were read once and never again.
    expect(load).toHaveBeenCalledTimes(1);
  },
);

test('a startup lane failure at launch names the startup, and one Retry shows At a Glance', async () => {
  peek.mockRejectedValue(new Error('synthetic inbox'));
  const { load } = await launch('active');
  await waitFor(() => expect(recovery()).toBeVisible());
  // The inbox is readable again by the time the user taps Retry.
  peek.mockResolvedValue(null);
  // A lane failure never claims that the assistant settings failed to load.
  expect(settingsError()).toBeNull();
  expect(screen.getByText(t('appEntry.startupUnavailable'))).toBeVisible();
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.press(screen.getByText(t('assistantAppearance.retry')));
  await waitFor(() => expect(splash()).toBeNull(), { timeout: 20_000 });
  expect(recovery()).toBeNull();
  expect(screen.getByTestId('startup-retained-scene')).not.toHaveProp(
    'accessibilityElementsHidden',
    true,
  );
  expect(load).toHaveBeenCalledTimes(1);
});

test('when Retry also fails, the startup notice and its Retry stay', async () => {
  peek.mockRejectedValue(new Error('synthetic inbox'));
  await launch('active');
  await waitFor(() => expect(recovery()).toBeVisible());
  await fireEvent.press(screen.getByText(t('assistantAppearance.retry')));
  await waitFor(() => expect(recovery()).toBeVisible());
  expect(screen.getByText(t('appEntry.startupUnavailable'))).toBeVisible();
  expect(screen.getByText(t('assistantAppearance.retry'))).toBeVisible();
  expect(settingsError()).toBeNull();
  // A later successful read on the next Retry still opens the app.
  peek.mockResolvedValue(null);
  await fireEvent.press(screen.getByText(t('assistantAppearance.retry')));
  await waitFor(() => expect(splash()).toBeNull(), { timeout: 20_000 });
  expect(recovery()).toBeNull();
});
