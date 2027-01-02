import { setColdOverviewOwner } from '../test-support/coldOverviewOwnerAppMocks';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import App from '../App';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { rootURLBridge } from '../src/appEntry/rootURLBridge';
import { syncLocalPreviouslyRequestedHealthKit } from '../src/healthkit/autoSyncLocal';
import { createAppointmentStore } from '../test-support/appointmentStore';
import {
  saveOverviewWidgetSelection,
  widgetSelectionKey,
} from '../src/routes/overview/metricSelection';

import { open as nativeOpen } from '../src/storage/officialDatabaseClient';
import {
  fixture as realOverviewFixture,
  first,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { notifyOverviewHeartRateImportCommitted } from '../src/healthkit/workoutImportEvents';
import { healthObservation } from '../../../packages/storage/__tests__/localQueryTestSupport';
test.each([
  'populated',
  'empty',
  'unavailable-first',
  'overlap',
  'step-failure',
  'tab-retired',
  'owner-retired',
  'owner-retired-before-acquire',
  'midnight',
  'time-zone',
  'widget-revision',
] as const)(
  'configured App keeps its protected initial and committed health display: %s',
  async mode => {
    jest.clearAllMocks();
    const f = await realOverviewFixture();
    const automatic = jest.mocked(syncLocalPreviouslyRequestedHealthKit);
    const appearance = jest.mocked(appearanceStore.load);
    const savedLoad = appearance.getMockImplementation();
    jest.useFakeTimers();
    jest.setSystemTime(first);
    const peek = jest.mocked(rootURLBridge.peek);
    peek.mockResolvedValue(null);
    const selected = createRecordRepository(f.database);
    await saveOverviewWidgetSelection(selected, [
      'sleep',
      'heartRate',
      'steps',
    ]);
    if (mode !== 'empty')
      await selected.put('health_observation', {
        ...healthObservation(
          'first-steps',
          'step_count',
          new Date(first - 3600000).toISOString(),
        ),
        value: { kind: 'quantity', unit: 'count', amount: 321 },
        ingestedAt: new Date(first).toISOString(),
      });
    if (mode === 'empty') {
      await selected.delete('health_observation', 'now');
      await selected.delete('health_observation', 'future');
    }
    let resume: (() => void) | undefined;
    if (mode === 'unavailable-first') {
      // Deliberately fail the exact reader black-box before its first SQL; this is a
      // control for timing, not evidence of the reported user's actual SQLITE error.
      const open = jest.mocked(nativeOpen);
      const real = open.getMockImplementation()!;
      open.mockImplementation(() => {
        throw new Error('Synthetic first reader unavailable');
      });
      resume = () => open.mockImplementation(real);
    }
    setColdOverviewOwner(f.database, f.read);
    appearance.mockImplementation(async configure => {
      configure?.(f.database);
      return { avatar: 'neutral', name: null };
    });
    const events: string[] = [];
    automatic.mockImplementation(async () => {
      events.push(
        'auto-at-query-' +
          f.queries.filter(sql => sql.includes('quantity_sources')).length +
          '-steps-' +
          f.queries.filter(sql => sql.includes('prior_overlap AS MATERIALIZED'))
            .length,
      );
      return { status: 'skipped', attemptedFeatures: [] };
    });
    const appointments = createAppointmentStore([]);
    const view = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    let restoreZone: (() => void) | undefined;
    try {
      if (mode === 'unavailable-first') {
        await screen.findByTestId('overview-metric-load-error');
        await waitFor(() => expect(automatic).toHaveBeenCalledTimes(1));
        resume?.();
        await fireEvent.press(screen.getByTestId('overview-metric-load-retry'));
      }
      await waitFor(() =>
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
      );
      expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
      expect(screen.getByTestId('overview-metric-heartRate')).toBeTruthy();
      // It was the production default tab, not a seeded/manual tab switch.
      expect(automatic).toHaveBeenCalledTimes(1);
      const value = within(
        screen.getByTestId('overview-metric-heartRate'),
      ).queryByLabelText(/72/u);
      if (mode !== 'empty') expect(value).toBeVisible();
      else expect(value).toBeNull();
      if (mode !== 'empty' && mode !== 'unavailable-first') {
        expect(events[0]).toMatch(/-steps-1$/);
        const release = f.holdChart();
        if (mode === 'owner-retired-before-acquire') {
          f.retire();
          await act(async () => notifyOverviewHeartRateImportCommitted());
          await screen.findByTestId('overview-metric-load-error');
          expect(screen.queryAllByLabelText(/321걸음/u)).toHaveLength(0);
          expect(screen.queryByTestId('overview-metric-heartRate')).toBeNull();
          release();
          return;
        }
        const scopeChanged =
          mode === 'midnight' ||
          mode === 'time-zone' ||
          mode === 'widget-revision';
        if (mode === 'step-failure' || scopeChanged) f.setStepsFailure(true);
        if (mode === 'midnight') jest.setSystemTime(first + 86400000);
        if (mode === 'time-zone') {
          const original = Intl.DateTimeFormat.prototype.resolvedOptions;
          const spy = jest
            .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
            .mockImplementation(function (this: Intl.DateTimeFormat) {
              return { ...original.call(this), timeZone: 'Pacific/Honolulu' };
            });
          restoreZone = () => spy.mockRestore();
        }
        if (mode === 'widget-revision') {
          const checkpoint =
            (await selected.getSyncCheckpoint(widgetSelectionKey))!;
          await selected.transaction(tx =>
            tx.putSyncCheckpoint({
              ...checkpoint,
              updatedAt: new Date(first + 1000).toISOString(),
            }),
          );
        }
        const readsBefore = f.queries.filter(sql =>
          sql.includes('quantity_sources'),
        ).length;
        await act(async () => notifyOverviewHeartRateImportCommitted());
        await waitFor(() =>
          expect(
            f.queries.filter(sql => sql.includes('quantity_sources')).length,
          ).toBe(readsBefore + 1),
        );
        expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled();
        expect(value).toBeVisible();
        expect(
          screen.getByTestId('overview-metric-summary-steps'),
        ).toBeVisible();
        if (mode === 'overlap') {
          await act(async () => {
            notifyOverviewHeartRateImportCommitted();
            notifyOverviewHeartRateImportCommitted();
          });
          expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled();
          expect(
            screen.getByTestId('overview-metric-summary-steps'),
          ).toBeVisible();
        }
        if (mode === 'tab-retired') {
          await fireEvent.press(screen.getByTestId('navigation-tab-records'));
          await screen.findByTestId('records-title');
        }
        if (mode === 'owner-retired') {
          expect(
            screen.getByTestId('overview-metric-summary-steps').props
              .accessibilityLabel,
          ).toContain('321');
          f.retire();
        }
        await act(async () => release());
        if (mode === 'owner-retired') {
          await waitFor(() => {
            expect(screen.queryAllByLabelText(/321걸음/u)).toHaveLength(0);
            expect(
              within(
                screen.getByTestId('overview-metric-heartRate'),
              ).queryByLabelText(/72/u),
            ).toBeNull();
          });
          return;
        }
        if (mode === 'tab-retired')
          await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
        await waitFor(() =>
          expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
        );
        if (mode === 'overlap')
          await waitFor(() =>
            expect(
              f.queries.filter(sql => sql.includes('quantity_sources')).length,
            ).toBe(readsBefore + 2),
          );
        if (scopeChanged)
          await waitFor(() =>
            expect(screen.queryAllByLabelText(/321걸음/u)).toHaveLength(0),
          );
        if (mode === 'step-failure') {
          expect(
            await screen.findByText('이전에 불러온 기록을 표시하고 있어요.'),
          ).toBeVisible();
          expect(
            screen.getByTestId('overview-metric-summary-steps'),
          ).toBeVisible();
        }
        expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
      }
    } finally {
      restoreZone?.();
      await view.unmount();
      f.close();
      jest.useRealTimers();
      if (savedLoad) appearance.mockImplementation(savedLoad);
      setColdOverviewOwner();
    }
  },
);
