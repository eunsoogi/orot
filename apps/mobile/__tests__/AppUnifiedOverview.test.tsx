import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import App from '../App';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('opens directly in one Overview tab with a retained composer and a dedicated history route', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const appointments = createAppointmentStore();
    await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    expect(screen.getByTestId('overview-overview-sections')).toBeVisible();
    expect(screen.queryByTestId('navigation-tab-conversation')).toBeNull();
    for (const id of [
      'overview-artifact-daily-report-create',
      'overview-artifact-visit-questions-create',
      'overview-create-possibility',
      'overview-artifact-health-summary-create',
    ])
      expect(screen.getByTestId(id)).toBeVisible();
    expect(screen.queryByTestId('overview-prepare-visit')).toBeNull();

    const input = screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input, 'Synthetic unsent dashboard draft');
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.getByTestId('records-title')).toBeVisible();
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      'Synthetic unsent dashboard draft',
    );

    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(
      await screen.findByTestId('conversation-history-page'),
    ).toBeVisible();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(
      await screen.findByTestId('overview-overview-sections'),
    ).toBeVisible();
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      'Synthetic unsent dashboard draft',
    );
  } finally {
    AppState.currentState = originalPhase;
  }
});
