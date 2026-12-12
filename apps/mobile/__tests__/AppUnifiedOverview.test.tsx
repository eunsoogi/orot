import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Keyboard } from 'react-native';
import App from '../App';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('opens directly in one Overview tab with a retained composer and a read-only conversation transcript', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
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
    expect(screen.queryByTestId('ai-feature-select-provider')).toBeNull();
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
    expect(screen.queryByTestId('overview-prepare-visit')).toBeNull();

    const input = screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input, 'Synthetic unsent dashboard draft');
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.getByTestId('records-title')).toBeVisible();
    expect(dismiss).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      'Synthetic unsent dashboard draft',
    );

    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(dismiss).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByTestId('conversation-read-only-transcript'),
    ).toBeVisible();
    expect(screen.queryByTestId('conversation-history-list')).toBeNull();
    expect(screen.queryByTestId('rag-conversation-send')).toBeNull();
    expect(screen.queryByTestId('rag-conversation-input')).toBeNull();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(
      await screen.findByTestId('overview-overview-sections'),
    ).toBeVisible();
    expect(screen.getByTestId('rag-conversation-input')).toHaveProp(
      'value',
      'Synthetic unsent dashboard draft',
    );
  } finally {
    dismiss.mockRestore();
    AppState.currentState = originalPhase;
  }
});
