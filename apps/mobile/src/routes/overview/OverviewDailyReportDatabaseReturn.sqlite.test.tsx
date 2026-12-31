import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import {
  dailyCard,
  dailyCreate,
  dailyDayChangeFixture,
  observationAt,
} from './testSupport/dailyDayChangeFixture';
import { AppState } from 'react-native';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../../i18n';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { installProtection } from './testSupport/overviewPossibilityFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('an admitted empty day stays visible on an inconclusive return and yields to a new database', async () => {
  const emptyDatabase = await dailyArtifactFixture();
  const savedDatabase = await dailyArtifactFixture();
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const protection = installProtection();
  const lookup = jest.spyOn(emptyDatabase.services.dailyReport, 'lookup');
  const ownership = { isCurrent: () => true, subscribe: () => () => {} };
  const suspend = () => {
    app.move('background');
    protection.phase();
  };
  let resolveSources = emptyDatabase.services.dailyReportSources;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const seed = savedDatabase.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (seed.status !== 'started') throw new Error('Missing saved-day seed');
    await seed.result;
    expect((await savedDatabase.reportStorage.lookup(identity)).status).toBe(
      'saved',
    );
    view = await render(
      <Mounted
        active
        ownership={ownership}
        store={emptyDatabase.store}
        services={{
          ...emptyDatabase.services,
          dailyReportSources: (...args) => resolveSources(...args),
        }}
      />,
    );
    const empty = t('overview.widget.daily.empty');
    const displayed = await screen.findByText(empty);
    const reads = lookup.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    await act(async () => suspend());
    expect(screen.getByText(empty)).toBe(displayed);
    protection.probe.mockRejectedValueOnce(
      new Error('temporary bridge failure'),
    );
    await act(async () => app.move('active'));
    expect(screen.getByText(empty)).toBe(displayed);
    expect(lookup).toHaveBeenCalledTimes(reads);

    await act(async () => {
      suspend();
      emptyDatabase.selectDatabase(savedDatabase.database);
      resolveSources = savedDatabase.services.dailyReportSources;
    });
    await act(async () => app.move('active'));
    expect(
      await screen.findByTestId('overview-artifact-daily-report-body'),
    ).toBeVisible();
    expect(screen.queryByText(empty)).toBeNull();
    expect(lookup.mock.calls.length).toBeGreaterThan(reads);
    expect(emptyDatabase.services.sendRagMessage).not.toHaveBeenCalled();
  } finally {
    await view?.unmount();
    clock.mockRestore();
    app.restore();
    AppState.currentState = phase;
    savedDatabase.close();
    emptyDatabase.close();
  }
});

test('a newly displayed same-day saved head settles an earlier empty-card press without another send', async () => {
  const f = await dailyDayChangeFixture({
    zone: 'UTC',
    day: '2035-01-01',
    now: '2035-01-01T12:00:00.000Z',
  });
  const gate = deferred<void>();
  const completed = deferred<void>();
  const read = f.check.getMockImplementation()!;
  f.check.mockImplementation(async (...args) => {
    const result = await read(...args);
    expect(result).toBe('today');
    completed.resolve();
    await gate.promise;
    return result;
  });
  try {
    await f.repository.put(
      'health_observation',
      observationAt('2035-01-01T10:00:00.000Z'),
    );
    await f.open();
    await waitFor(() => expect(f.check).toHaveBeenCalledTimes(1));
    await completed.promise;
    await fireEvent.press(screen.getByTestId(dailyCreate));
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    // The same database now really contains a saved report. Returning to
    // the card opens that head while the older completed receipt is held.
    await f.closeCard();
    const other = f.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (other.status !== 'started')
      throw new Error('Cannot seed new saved head');
    await other.result;
    expect((await f.reportStorage.lookup(identity)).status).toBe('saved');
    await f.open();
    expect(await screen.findByTestId(`${dailyCard}-body`)).toBeVisible();
    const modelCalls = f.generate.mock.calls.length;
    expect(modelCalls).toBeGreaterThan(0);
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    await act(async () => {
      gate.resolve();
      await f.check.mock.results[0]!.value;
    });
    expect(screen.getByTestId(`${dailyCard}-body`)).toBeVisible();
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    expect(f.generate).toHaveBeenCalledTimes(modelCalls);
  } finally {
    gate.resolve();
    await f.close();
  }
});
