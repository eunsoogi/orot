import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import App from '../App';
import { decodeRootURL } from '../src/appEntry/rootDestination';
import { rootURLBridge } from '../src/appEntry/rootURLBridge';
import * as sessions from '../src/ragConversation/conversationSessions';
import { createAppointmentStore } from '../test-helpers/appointmentStore';

jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock('../src/appEntry/rootURLBridge', () => ({
  rootURLBridge: {
    peek: jest.fn(),
    acknowledge: jest.fn(),
    subscribe: jest.fn(),
  },
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('a legacy conversation link returns to the existing session and draft', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const createSessions = jest.spyOn(sessions, 'createConversationSessions');
  let wake = () => {};
  let pending: { id: string; destination: string | null } | null = null;
  jest.mocked(rootURLBridge.peek).mockImplementation(async () => pending);
  jest.mocked(rootURLBridge.acknowledge).mockImplementation(async () => {
    pending = null;
  });
  jest.mocked(rootURLBridge.subscribe).mockImplementation(listener => {
    wake = listener;
    return () => {};
  });
  try {
    const appointments = createAppointmentStore();
    const view = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    await waitFor(() => expect(rootURLBridge.subscribe).toHaveBeenCalled());
    const ownerIndex = createSessions.mock.calls.findIndex(
      ([options]) => options?.retention,
    );
    expect(ownerIndex).toBeGreaterThanOrEqual(0);
    const store = createSessions.mock.results[ownerIndex].value;
    const ownerCount = () =>
      createSessions.mock.calls.filter(([options]) => options?.retention)
        .length;
    const ownersBefore = ownerCount();
    const activeId = store.getSnapshot().activeId;
    const input = screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input, 'Synthetic retained draft');
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.getByTestId('records-title')).toBeVisible();

    // Native inbox delivery is simulated; decoding and the mounted app routing are real.
    pending = {
      id: 'legacy-link',
      destination: decodeRootURL('orot://open/v1/conversation'),
    };
    await act(async () => wake());
    await waitFor(() =>
      expect(rootURLBridge.acknowledge).toHaveBeenCalledWith('legacy-link'),
    );
    expect(screen.getByTestId('overview-overview-sections')).toBeVisible();
    expect(screen.getByTestId('rag-conversation-input')).toHaveDisplayValue(
      'Synthetic retained draft',
    );
    expect(store.getSnapshot().activeId).toBe(activeId);
    expect(ownerCount()).toBe(ownersBefore);
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    await view.unmount();
  } finally {
    createSessions.mockRestore();
    AppState.currentState = phase;
  }
});
