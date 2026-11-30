import { AppState } from 'react-native';
import { render, screen, within } from '@testing-library/react-native';
import type { Appointment } from '@orot/storage';
import App from '../App';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import { savedOverviewQuestions } from '../test-helpers/overviewFixtures';

jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const mockLoadSaved = jest.fn();
jest.mock('../src/aiFeatures/integration/featureServices', () => {
  const actual = jest.requireActual(
    '../src/aiFeatures/integration/featureServices',
  );
  return {
    ...actual,
    createAiFeatureServices: (...args: unknown[]) => ({
      ...actual.createAiFeatureServices(...args),
      loadSavedVisitQuestions: mockLoadSaved,
    }),
  };
});

test('Overview displays saved questions without duplicating appointment and evidence cards', async () => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => jest.fn(),
  });
  const appointment: Appointment = {
    id: 'saved-visit',
    effectiveAt: new Date(Date.now() + 60_000).toISOString(),
    recordedAt: '2026-01-01T09:00:00Z',
    ingestedAt: '2026-01-01T09:00:00Z',
    status: 'scheduled',
    clinicLabel: '저장 영역 합성 예약',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  const store = createAppointmentStore([appointment]);
  const saved = savedOverviewQuestions(appointment.id, ['저장한 합성 질문']);
  if (saved.status !== 'ready') throw new Error('Expected a ready fixture');
  mockLoadSaved.mockResolvedValue({
    ...saved,
    savedAppointmentDates: new Map([
      [saved.questions[0]!.identity.id, appointment.effectiveAt],
    ]),
    restorationNotice: '합성 근거 복원 안내',
  });
  await render(
    <App
      loadAppointments={async () => store.repository}
      loadRecordings={async () => []}
    />,
  );
  const preview = within(
    await screen.findByTestId('overview-saved-visit-questions'),
  );
  expect(preview.getByText('저장한 합성 질문')).toBeVisible();
  expect(preview.getByText('합성 질문')).toBeVisible();
  expect(preview.queryByTestId('visit-day-appointment')).toBeNull();
  expect(preview.queryByTestId('visit-day-provenance')).toBeNull();
  expect(preview.queryByText('합성 근거 복원 안내')).toBeNull();
  expect(
    within(screen.getByTestId('overview-next-appointment')).getByText(
      '저장 영역 합성 예약',
    ),
  ).toBeVisible();
  expect(mockLoadSaved).toHaveBeenCalledWith(appointment.id);
});
