import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { installReportProtection } from './testSupport/summaryProtection';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { monitorOverviewCreate } from './testSupport/overviewCreateContinuity';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('Daily return and lock notifications keep the settled report without rereads', async () => {
  const fixture = await dailyArtifactFixture();
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const native = installReportProtection();
  const { probe } = native;
  const lookup = jest.spyOn(fixture.services.dailyReport!, 'lookup');
  const sources = jest.spyOn(fixture.services, 'dailyReportSources');
  let owns = true;
  const ownerChanges = new Set<() => void>();
  const ownership = {
    isCurrent: () => owns,
    subscribe(listener: () => void) {
      ownerChanges.add(listener);
      return () => {
        ownerChanges.delete(listener);
      };
    },
  };
  const openSource = jest.fn();
  const dashboard = (active: boolean) => (
    <Mounted
      active={active}
      ownership={ownership}
      store={fixture.store}
      services={fixture.services}
      onOpenSource={openSource}
    />
  );
  const action = monitorOverviewCreate(app, native);
  const view = await render(dashboard(true), { wrapper: action.wrapper });
  const body = 'overview-artifact-daily-report-body';
  const create = 'overview-artifact-daily-report-create';
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    const empty = t('overview.widget.daily.empty');
    const loading = t('overview.widget.daily.loading');
    const hidden = { includeHiddenElements: true };
    expect(screen.getByText(empty)).toBeVisible();
    const emptyReads = lookup.mock.calls.length;
    expect(emptyReads).toBeGreaterThan(0);
    const checks = probe.mock.calls.length;
    await action.check(create, () =>
      expect(screen.getByText(empty)).toBeVisible(),
    );
    expect(probe).toHaveBeenCalledTimes(checks);
    expect(lookup).toHaveBeenCalledTimes(emptyReads);
    await act(async () => {
      native.phase('background');
      app.move('background');
    });
    await act(async () => app.move('active'));
    expect(screen.getByText(empty)).toBeVisible();
    expect(screen.queryByText(loading, hidden)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(emptyReads);
    await act(async () => {
      native.phase('active');
    });
    expect(screen.getByText(empty)).toBeVisible();
    expect(lookup).toHaveBeenCalledTimes(emptyReads);

    await fireEvent.press(screen.getByTestId(create));
    expect(await screen.findByTestId(body)).toBeVisible();
    const displayed = screen.getByTestId(body);
    const shell = screen.getByTestId('overview-artifact-daily-report');
    await fireEvent.press(
      screen.getByTestId('overview-daily-report-source-sources'),
    );
    const statistic = screen.queryByTestId(
      'overview-daily-report-source-statistic-0',
    );
    if (statistic) await fireEvent.press(statistic);
    const source = screen.getAllByTestId(
      /overview-daily-report-source-.*-member-0$/u,
    )[0]!;
    const sourceID = source.props.testID;
    expect(source).toBeEnabled();
    const initial = lookup.mock.calls.length;
    const initialSources = sources.mock.calls.length;
    const initialChecks = probe.mock.calls.length;
    expect(initial).toBeGreaterThan(0);
    await action.check('overview-artifact-daily-report-details', () => {
      expect(screen.getByTestId(body)).toBe(displayed);
      expect(screen.getByTestId(sourceID)).toBe(source);
    });
    for (const order of ['native-first', 'react-first'] as const) {
      await act(async () => {
        native.phase('background');
        app.move('background');
      });
      expect(screen.getByTestId(body, hidden)).toBe(displayed);
      expect(displayed).toBeVisible();
      expect(screen.getByTestId(sourceID)).toBe(source);
      expect(source).toBeEnabled();
      await fireEvent.press(source);
      expect(openSource).not.toHaveBeenCalled();
      expect(sources).toHaveBeenCalledTimes(initialSources);
      expect(lookup).toHaveBeenCalledTimes(initial);
      await act(async () => {
        if (order === 'native-first') {
          native.phase('active');
        }
        app.move('active');
      });
      if (order === 'react-first') {
        expect(screen.getByTestId('overview-artifact-daily-report')).toBe(
          shell,
        );
        expect(shell).toBeVisible();
        expect(
          screen.getByTestId('overview-artifact-daily-report-details', hidden),
        ).toBeEnabled();
        expect(source).toBeEnabled();
        if (statistic) expect(statistic).toBeEnabled();
        expect(screen.getByTestId(body, hidden)).toBe(displayed);
        expect(displayed).toBeVisible();
        expect(screen.queryByText(loading, hidden)).toBeNull();
        expect(lookup).toHaveBeenCalledTimes(initial);
        await act(async () => {
          native.phase('active');
        });
      }
      expect(await screen.findByTestId(body)).toBe(displayed);
      expect(screen.getByTestId(sourceID)).toBe(source);
      expect(source).toBeEnabled();
      expect(probe).toHaveBeenCalledTimes(initialChecks);
      expect(displayed).toBeVisible();
      expect(lookup).toHaveBeenCalledTimes(initial);
      expect(sources).toHaveBeenCalledTimes(initialSources);
    }
    await act(async () => {
      native.protect(false);
    });
    expect(screen.getByTestId(body, hidden)).toBe(displayed);
    await act(async () => {
      native.protect(true);
    });
    expect(screen.getByTestId(body, hidden)).toBe(displayed);
    expect(lookup).toHaveBeenCalledTimes(initial);
    expect(sources).toHaveBeenCalledTimes(initialSources);
    expect(probe).toHaveBeenCalledTimes(initialChecks);
    const lastRead = lookup.mock.calls.length;
    // Active can drop while a still-current holder is parked behind a nested route.
    await view.rerender(dashboard(false));
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(lastRead);
    await view.rerender(dashboard(true));
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(lookup).toHaveBeenCalledTimes(lastRead);

    const replacement = await dailyArtifactFixture();
    try {
      await act(async () => {
        native.phase('background');
        app.move('background');
        fixture.selectDatabase(replacement.database);
      });
      await act(async () => {
        native.phase('active');
        app.move('active');
      });
      expect(screen.queryByTestId(body, hidden)).toBeNull();
      expect(await replacement.reportStorage.lookup(identity)).toEqual({
        status: 'missing',
      });
      await waitFor(() =>
        expect(lookup.mock.calls.length).toBeGreaterThan(lastRead),
      );
      expect(screen.queryByTestId(body, hidden)).toBeNull();
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1);
    } finally {
      replacement.close();
    }

    await act(async () => {
      owns = false;
      for (const change of ownerChanges) change();
    });
    expect(screen.queryByTestId(body, hidden)).toBeNull();
  } finally {
    await view.unmount();
    app.restore();
    clock.mockRestore();
    AppState.currentState = originalPhase;
    fixture.close();
  }
});
