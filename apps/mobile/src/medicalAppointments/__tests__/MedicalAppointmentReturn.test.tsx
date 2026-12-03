import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  renderWithRootSafeArea,
  withRootSafeArea,
} from '../../../test-support/safeAreaTestProviders';
import type { CalendarBridge } from '../../calendar/types';
import * as calendarModel from '../../calendarModelSettings/resolveCalendarModel';
import { bindAppointmentRepositoryOwner } from '../../storage/appointmentRepositoryOwner';
import * as workflow from '../classificationWorkflow';
import { medicalAppointmentCopy as copy } from '../copy.ko';
import MedicalAppointmentRoute from '../MedicalAppointmentRoute';
import {
  calendarSyncState,
  event,
  repository,
  result,
  selectedProvider,
} from '../MedicalAppointmentClassificationScreenTestFixtures';

let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => mockFocused,
}));

afterEach(() => {
  mockFocused = true;
  jest.restoreAllMocks();
});

async function openClassification() {
  const candidate = event('candidate', '기존 진료 일정', '2035-06-02');
  const option = selectedProvider();
  jest.spyOn(calendarModel, 'resolveCalendarModel').mockResolvedValue({
    status: 'ready',
    selection: { providerId: option.provider.id, modelId: option.modelId },
    option,
    modelId: option.modelId,
    provider: option.provider,
    recipient: 'local',
    remoteProcessing: false,
  });
  jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockResolvedValue(result([candidate]));
  let owner = {};
  const previousOwner = owner;
  const previous = bindAppointmentRepositoryOwner(
    repository(),
    owner,
    () => owner === previousOwner,
  );
  const replacement = repository();
  const loadAppointments = jest.fn(async () =>
    owner === previousOwner ? previous : replacement,
  );
  const bridge: CalendarBridge = {
    requestAccessAndListUpcomingEvents: jest.fn(),
    addEventStoreListener: jest.fn(() => ({ remove: jest.fn() })),
    findEvent: jest.fn(async () => ({
      access: 'fullAccess' as const,
      event: candidate,
    })),
  };
  const route = (calendarSync = calendarSyncState([candidate])) => (
    <MedicalAppointmentRoute
      bridge={bridge}
      calendarSync={calendarSync}
      manual={false}
      onOpenCalendarSettings={jest.fn()}
      loadAppointments={loadAppointments}
    />
  );
  const view = await renderWithRootSafeArea(route());
  const start = await screen.findByTestId('medical-appointment-import');
  await fireEvent.press(start);
  await screen.findByText('기존 진료 일정');
  return {
    candidate,
    loadAppointments,
    replaceDatabase: () => {
      owner = {};
    },
    rerender: (sync?: ReturnType<typeof calendarSyncState>) =>
      view.rerender(withRootSafeArea(route(sync))),
  };
}

test('retires settled results when the calendar snapshot reports revoked access', async () => {
  const { rerender, candidate } = await openClassification();
  await rerender(calendarSyncState([candidate], 'denied'));
  expect(screen.queryByText('기존 진료 일정')).toBeNull();
  expect(screen.getByText(copy.permissionUnavailable)).toBeVisible();
});

test('reopens the repository after going back with the same loader and a new database', async () => {
  const { rerender, replaceDatabase, loadAppointments } =
    await openClassification();
  mockFocused = false;
  await rerender();
  replaceDatabase();
  mockFocused = true;
  await rerender();
  await waitFor(() => expect(loadAppointments).toHaveBeenCalledTimes(2));
  expect(
    await screen.findByTestId('medical-appointment-fullscreen'),
  ).toBeVisible();
  expect(screen.queryByText('기존 진료 일정')).toBeNull();
});
