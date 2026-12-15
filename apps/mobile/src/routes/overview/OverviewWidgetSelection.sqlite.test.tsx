import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/localStorage';
import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { openLocalStorage } from '../../storage/secureDatabase';
import { OverviewMetricSelectionRoute } from './OverviewMetricSelectionRoute';
import {
  loadOverviewMetricSelectionProof,
  saveOverviewWidgetSelection,
  widgetSelectionKey,
} from './metricSelection';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  useNavigationRouteScrollSuspension: () => undefined,
}));

test('the stock editor keeps health order and ignores old report IDs without rewriting their sidecar', async () => {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async fixture => {
      const records = createRecordRepository(fixture.database);
      jest.mocked(openLocalStorage).mockResolvedValue(records);
      const onBack = jest.fn(async () => true);
      const actions: Parameters<
        typeof OverviewMetricSelectionRoute
      >[0]['actions'] = {
        route: {
          key: 'synthetic-overview-widget-editor',
          name: 'overview-metric-selection',
        },
        onBack,
        onHome: jest.fn(async () => false),
        push: jest.fn(() => null),
        replace: jest.fn(() => null),
        registerLeaveState: jest.fn(() => () => {}),
      };
      // Old release: one report reordered before the metrics and the other hidden.
      await saveOverviewWidgetSelection(records, [
        'health-summary',
        'steps',
        'sleep',
      ]);
      const oldSidecar = await records.getSyncCheckpoint(widgetSelectionKey);
      const editor = await render(
        <OverviewMetricSelectionRoute actions={actions} />,
      );
      await screen.findByTestId('overview-metric-selection-sleep');
      const choice = (id: string) =>
        screen.getByTestId('overview-metric-selection-' + id);
      const save = () => screen.getByTestId('overview-metric-selection-save');
      const selected = () =>
        screen
          .getAllByRole('checkbox', { checked: true })
          .map(node => node.props.testID);
      for (const report of ['possibilities', 'health-summary']) {
        expect(
          screen.queryByTestId('overview-metric-selection-' + report),
        ).toBeNull();
        expect(
          screen.queryByTestId('overview-metric-reorder-' + report),
        ).toBeNull();
      }
      expect(selected()).toEqual([
        'overview-metric-selection-steps',
        'overview-metric-selection-sleep',
      ]);
      await fireEvent.press(choice('sleep'));
      expect(save()).toBeDisabled(); // A legacy report cannot count as a second metric.
      await fireEvent.press(choice('heartRate'));
      await fireEvent.press(choice('steps'));
      expect(save()).toBeEnabled(); // Heart-only is still valid.
      await fireEvent.press(choice('sleep'));
      await fireEvent(
        screen.getByTestId('overview-metric-reorder-sleep'),
        'accessibilityAction',
        {
          nativeEvent: { actionName: 'decrement' },
        },
      );
      await fireEvent.press(save());
      await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
      expect(
        (await loadOverviewMetricSelectionProof(records)).selection,
      ).toEqual(['sleep', 'heartRate']);
      expect(await records.getSyncCheckpoint(widgetSelectionKey)).toEqual(
        oldSidecar,
      );
      const proof = await loadOverviewMetricSelectionProof(records);
      await editor.unmount();
      const reopened = await render(
        <OverviewMetricSelectionRoute actions={actions} />,
      );
      await screen.findByTestId('overview-metric-selection-sleep');
      await fireEvent.press(save());
      await waitFor(() => expect(onBack).toHaveBeenCalledTimes(2));
      expect(await loadOverviewMetricSelectionProof(records)).toEqual(proof);
      expect(await records.getSyncCheckpoint(widgetSelectionKey)).toEqual(
        oldSidecar,
      );
      await reopened.unmount();
    },
  );
});

test('the At a Glance editor reports a denied read without a retry or invalid save action', async () => {
  jest
    .mocked(openLocalStorage)
    .mockRejectedValueOnce(new Error('Synthetic local read denied'));
  await render(
    <OverviewMetricSelectionRoute
      actions={{
        route: { key: 'synthetic-edit', name: 'overview-metric-selection' },
        onBack: jest.fn(async () => true),
        onHome: jest.fn(async () => false),
        push: jest.fn(() => null),
        replace: jest.fn(() => null),
        registerLeaveState: jest.fn(() => () => {}),
      }}
    />,
  );
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
  expect(screen.queryByTestId('overview-metric-selection-save')).toBeNull();
});
