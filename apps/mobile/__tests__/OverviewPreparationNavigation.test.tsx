import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react-native';
import type { Appointment } from '@orot/storage';
import App from '../App';
import { withAppointmentChangeEvents } from '../src/appointments/appointmentChangeEvents';
import { defaultVisitQuestionRouteOperations } from '../src/aiFeatures/integration/visitQuestionsRouteOperations';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../src/ragConversation/conversationExecutionLease';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import {
  expectSavedVisitReadFailure,
  savedOverviewQuestions,
} from '../test-helpers/overviewFixtures';
jest.mock('../src/ragConversation/conversationExecutionNative');
let protectedData = true;
const watchers = new Set<(event: ConversationExecutionEvent) => void>();
const exposeProtectedData = (available: boolean) => {
  protectedData = available;
  watchers.forEach(listener => listener({ kind: 'protectedData', available }));
};
const createVisit = 'overview-artifact-visit-questions-create';
const savedPreview = 'overview-saved-visit-questions';
beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
  protectedData = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => protectedData,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
});
const mockPrepareVisit = jest.fn();
const mockLoadQuestions = jest.fn(async (id: string) =>
  savedOverviewQuestions(id, ['예약별 합성 질문: ' + id]),
);
jest.mock('../src/aiFeatures/integration/featureServices', () => {
  const actual = jest.requireActual(
    '../src/aiFeatures/integration/featureServices',
  );
  return {
    ...actual,
    createAiFeatureServices: (...args: unknown[]) => ({
      ...actual.createAiFeatureServices(...args),
      loadSavedVisitQuestions: mockLoadQuestions,
      prepareVisitQuestionTurn: mockPrepareVisit,
    }),
  };
});
test('a visit canceled after Home loads never falls back to another future Calendar visit', async () => {
  const shown = appointment('취소할 표시 예약', 60_000);
  const other = appointment('다른 미래 Calendar 예약', 3_600_000, true);
  const store = createAppointmentStore([shown, other]);
  protectedData = false;
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
    />,
  );
  expect(await screen.findByTestId(createVisit)).toBeDisabled();
  expect(screen.getByText(shown.clinicLabel!)).toBeVisible();
  await act(async () =>
    withAppointmentChangeEvents(store.repository).cancel(shown.id),
  );
  await act(async () => exposeProtectedData(true));
  await expectSavedVisitReadFailure();
  expect(screen.queryByTestId('appointment-preparation')).toBeNull();
  expect(screen.queryByText(other.clinicLabel!)).toBeNull();
  expect(mockLoadQuestions.mock.calls.every(([id]) => id === shown.id)).toBe(
    true,
  );
  expect(mockPrepareVisit).not.toHaveBeenCalled();
});
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

function appointment(
  id: string,
  offset: number,
  calendar = false,
  endsAfter?: number,
): Appointment {
  const now = Date.now();
  return {
    id,
    effectiveAt: new Date(now + offset).toISOString(),
    ...(endsAfter === undefined
      ? {}
      : { endsAt: new Date(now + endsAfter).toISOString() }),
    recordedAt: new Date(now).toISOString(),
    ingestedAt: new Date(now).toISOString(),
    status: 'scheduled',
    clinicLabel: id,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    ...(calendar
      ? {
          calendarEventIdentifier: 'event-' + id,
          calendarEventSnapshot: {
            title: id,
            timeZoneIdentifier: 'Asia/Seoul',
            isAllDay: false,
            occurrenceDate: null,
            isDetached: false,
            recurrenceRules: [],
          },
        }
      : {}),
  };
}

/** Use the production App controller and destination, rather than only observing a button callback. */
test.each(['manual', 'ongoing-calendar'] as const)(
  'opens read-only questions for a displayed %s visit without selecting another appointment',
  async kind => {
    const shown =
      kind === 'manual'
        ? appointment('표시한 수동 예약', 60_000)
        : appointment('표시한 진행 중 예약', -60_000, true, 120_000);
    const other = appointment('다른 미래 Calendar 예약', 3_600_000, true);
    const store = createAppointmentStore([other, shown]);
    mockLoadQuestions.mockClear();
    await render(
      <App
        loadAppointments={async () => store.repository}
        loadRecordings={async () => []}
      />,
    );
    expect(
      within(await screen.findByTestId('overview-next-appointment')).getByText(
        shown.clinicLabel!,
      ),
    ).toBeVisible();
    expect(
      within(await screen.findByTestId(savedPreview)).getByText(
        '예약별 합성 질문: ' + shown.id,
      ),
    ).toBeVisible();
    expect(screen.getByTestId(createVisit)).toBeDisabled();
    expect(screen.queryByTestId('appointment-preparation')).toBeNull();
    expect(screen.queryByTestId('conversation-visit-prepare')).toBeNull();
    expect(mockLoadQuestions).not.toHaveBeenCalledWith(other.id);
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.queryByTestId(savedPreview)).toBeNull();
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(
      within(await screen.findByTestId(savedPreview)).getByText(
        '예약별 합성 질문: ' + shown.id,
      ),
    ).toBeVisible();
    expect(mockLoadQuestions).not.toHaveBeenCalledWith(other.id);
    expect(mockPrepareVisit).not.toHaveBeenCalled();
  },
);

test('a future Calendar visit opens its saved questions without generation', async () => {
  const shown = appointment('생성할 Calendar 예약', 3_600_000, true);
  const store = createAppointmentStore([shown]);
  const option = createAppleSelectionOption('available');
  const query = jest
    .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
    .mockResolvedValue(shown);
  try {
    await render(
      <App
        loadAppointments={async () => store.repository}
        loadRecordings={async () => []}
        aiFeatureServiceDependencies={{
          selectedAi: {
            selectionStore: {
              load: async () => ({
                providerId: option.provider.id,
                modelId: option.modelId,
              }),
              save: async () => {},
              clear: async () => {},
            },
            loadAppleOption: async () => option,
          },
        }}
      />,
    );
    expect(
      within(await screen.findByTestId(savedPreview)).getByText(
        '예약별 합성 질문: ' + shown.id,
      ),
    ).toBeVisible();
    expect(screen.queryByTestId('conversation-visit-prepare')).toBeNull();
    expect(screen.queryByTestId('next-visit-generate')).toBeNull();
    // Displaying saved questions is one saved read with no appointment re-check.
    expect(query).not.toHaveBeenCalled();
    expect(mockLoadQuestions).toHaveBeenCalledTimes(1);
    expect(mockLoadQuestions).toHaveBeenCalledWith(shown.id);
    expect(mockPrepareVisit).not.toHaveBeenCalled();
  } finally {
    query.mockRestore();
  }
});

test('a held saved result cannot paint after its displayed appointment is canceled', async () => {
  const shown = appointment('늦게 읽은 예약', 60_000);
  const other = appointment('바꾸면 안 되는 예약', 3_600_000, true);
  const store = createAppointmentStore([shown, other]);
  let release!: (saved: ReturnType<typeof savedOverviewQuestions>) => void;
  mockLoadQuestions.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
    />,
  );
  await waitFor(() => expect(mockLoadQuestions).toHaveBeenCalledWith(shown.id));
  await act(async () =>
    withAppointmentChangeEvents(store.repository).cancel(shown.id),
  );
  await act(async () =>
    release(
      savedOverviewQuestions(shown.id, ['취소 후 보이지 않을 합성 질문']),
    ),
  );
  await expectSavedVisitReadFailure();
  expect(screen.queryByText('취소 후 보이지 않을 합성 질문')).toBeNull();
  expect(mockLoadQuestions).not.toHaveBeenCalledWith(other.id);
  expect(mockPrepareVisit).not.toHaveBeenCalled();
});
