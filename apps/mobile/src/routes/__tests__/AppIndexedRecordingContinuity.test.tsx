import { AppState, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import App from '../../../App';
import type { AppRootTab } from '../../navigation/rootTabs';
import { createNavigationController } from '../../navigation/navigationController';
import { loadRecordingSummaries } from '../../recording/loadRecordingSummaries';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { AppOverviewDataBoundary } from '../AppOverviewDataBoundary';
import type { AppNavigationRoute } from '../appNavigationRoute';

jest.mock('../../recording/loadRecordingSummaries', () => ({
  loadRecordingSummaries: jest.fn(async () => []),
}));

jest.mock('../../../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('indexed audio has no legacy snapshot request on root or child return', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const { repository } = createAppointmentStore([]);
  const loadAppointments = async () => repository;
  const scene = (activeTab: AppRootTab) => (
    <AppOverviewDataBoundary
      controller={controller}
      activeTab={activeTab}
      loadAppointments={loadAppointments}
      loadRecordings={loadRecordingSummaries}
    >
      <Text>{activeTab}</Text>
    </AppOverviewDataBoundary>
  );

  const { rerender } = await render(scene('records'));
  expect(screen.getByText('records')).toBeVisible();
  await rerender(scene('overview'));
  expect(screen.getByText('overview')).toBeVisible();
  await act(async () => {
    controller.push('schedule');
  });
  expect(controller.getSnapshot().currentRoute.name).toBe('schedule');
  await act(async () => {
    controller.reconcileNativeBack(controller.getSnapshot().currentRoute.key);
  });
  expect(controller.getSnapshot().currentRoute.name).toBe('root');
  expect(screen.getByText('overview')).toBeVisible();
  expect(loadRecordingSummaries).not.toHaveBeenCalled();
});

test('stock indexed dashboard keeps its visible actions and composer without loading legacy recordings', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const bridge = jest.mocked(loadRecordingSummaries);
  bridge.mockClear();
  const { repository } = createAppointmentStore([]);
  const view = await render(<App loadAppointments={async () => repository} />);
  try {
    expect(screen.getByTestId('overview-overview-sections')).toBeVisible();
    for (const id of [
      'overview-artifact-daily-report-create',
      'overview-open-analysis-possibilities',
      'overview-open-analysis-health-summary',
    ])
      expect(screen.getByTestId(id)).toBeVisible();
    // With no appointment there is nothing to prepare questions for.
    expect(
      screen.queryByTestId('overview-artifact-visit-questions'),
    ).toBeNull();
    const draft = 'Synthetic retained draft';
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      draft,
    );
    await fireEvent.press(
      screen.getByTestId('overview-open-analysis-possibilities'),
    );
    expect(screen.getByTestId('overview-analysis-possibilities')).toBeVisible();
    const detailComposer = screen.getByTestId('rag-conversation-input');
    expect(detailComposer).toBeVisible();
    expect(detailComposer).toHaveProp('value', draft);
    expect(screen.queryByTestId('overview-analysis-back')).toBeNull();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      draft,
    );
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(
      await screen.findByTestId('records-open-saved-recordings'),
    ).toBeVisible();
    expect(
      await screen.findByTestId('records-open-health-library'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      draft,
    );
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(
      await screen.findByTestId('conversation-read-only-transcript'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(
      await screen.findByTestId('overview-overview-sections'),
    ).toBeVisible();
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      draft,
    );
    expect(bridge).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    AppState.currentState = previous;
  }
});
