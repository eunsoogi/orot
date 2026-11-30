import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { openLocalStorage } from '../../storage/secureDatabase';
import { OverviewMetricSelectionRoute } from './OverviewMetricSelectionRoute';
import {
  loadOverviewMetricSelectionProof,
  loadOverviewWidgetSelection,
  saveOverviewMetricSelection,
} from './metricSelection';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  useNavigationRouteScrollSuspension: () => undefined,
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
}));

test('the stock editor migrates old metrics and restores report order and hiding without changing existing metric proof', async () => {
  const fixture = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(fixture.database);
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
    await expect(loadOverviewWidgetSelection(records)).resolves.toEqual([
      'sleep',
      'heartRate',
      'possibilities',
      'health-summary',
    ]);
    await saveOverviewMetricSelection(records, ['steps', 'sleep']);
    const initialProof = await loadOverviewMetricSelectionProof(records);
    const editor = await render(
      <OverviewMetricSelectionRoute actions={actions} />,
    );
    const choice = (id: string) =>
      screen.getByTestId('overview-metric-selection-' + id);
    await expect(loadOverviewWidgetSelection(records)).resolves.toEqual([
      'steps',
      'sleep',
      'possibilities',
      'health-summary',
    ]);
    await screen.findByTestId('overview-metric-selection-possibilities');
    expect(choice('possibilities')).toBeChecked();
    expect(choice('health-summary')).toBeChecked();
    await fireEvent.press(choice('possibilities'));
    const handle = () =>
      screen.getByTestId('overview-metric-reorder-health-summary');
    await fireEvent(handle(), 'accessibilityAction', {
      nativeEvent: { actionName: 'decrement' },
    });
    await fireEvent(handle(), 'accessibilityAction', {
      nativeEvent: { actionName: 'decrement' },
    });
    await fireEvent.press(screen.getByTestId('overview-metric-selection-save'));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(await loadOverviewWidgetSelection(records)).toEqual([
      'health-summary',
      'steps',
      'sleep',
    ]);
    expect(await loadOverviewMetricSelectionProof(records)).toEqual(
      initialProof,
    );
    await editor.unmount();
    const reopened = await render(
      <OverviewMetricSelectionRoute actions={actions} />,
    );
    await screen.findByTestId('overview-metric-selection-possibilities');
    expect(choice('possibilities')).not.toBeChecked();
    expect(
      screen
        .getAllByRole('checkbox', { checked: true })
        .map(node => node.props.testID),
    ).toEqual(
      ['health-summary', 'steps', 'sleep'].map(
        name => 'overview-metric-selection-' + name,
      ),
    );
    await reopened.unmount();
  } finally {
    fixture.close();
  }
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
