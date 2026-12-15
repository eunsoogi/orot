import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  renderWithRootSafeArea,
  withRootSafeArea,
} from '../../../test-support/safeAreaTestProviders';
import type { CalendarBridge } from '../../calendar/types';
import * as calendarModel from '../../calendarModelSettings/resolveCalendarModel';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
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
} from '../testSupport/MedicalAppointmentClassificationScreenTestFixtures';

let mockFocused = true;
jest.mock('@react-navigation/native', () =>
  require('../../../test-support/navigationMock').navigationMock(
    () => mockFocused,
    true,
  ),
);

afterEach(() => {
  mockFocused = true;
  jest.restoreAllMocks();
});

async function openClassification(remote = false) {
  const candidate = event('candidate', '기존 진료 일정', '2035-06-02');
  const baseOption = selectedProvider();
  const option = remote
    ? {
        ...baseOption,
        privacyBoundary: 'selected-context-remote' as const,
      }
    : baseOption;
  const resolve = jest
    .spyOn(calendarModel, 'resolveCalendarModel')
    .mockResolvedValue({
      status: 'ready',
      selection: { providerId: option.provider.id, modelId: option.modelId },
      option,
      modelId: option.modelId,
      provider: option.provider,
      recipient: remote ? 'OpenAI API' : 'local',
      remoteProcessing: remote,
    });
  const classify = jest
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
    classify,
    previous,
    loadAppointments,
    resolve,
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

test('retires settled and delayed results when Calendar becomes write-only', async () => {
  const { candidate, classify, previous, rerender } =
    await openClassification();
  await rerender(calendarSyncState([candidate], 'writeOnly'));
  expect(screen.queryByText('기존 진료 일정')).toBeNull();
  await rerender(calendarSyncState([candidate]));
  let finish!: (value: workflow.ClassificationRunResult) => void;
  classify.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await fireEvent.press(screen.getByTestId('medical-appointment-import'));
  await waitFor(() => expect(classify).toHaveBeenCalledTimes(2));
  const saves = jest.mocked(previous.confirmCalendarEvent).mock.calls.length;
  await rerender(calendarSyncState([candidate], 'writeOnly'));
  await act(async () => finish(result([candidate])));
  expect(screen.queryByText('기존 진료 일정')).toBeNull();
  expect(previous.confirmCalendarEvent).toHaveBeenCalledTimes(saves);
});

test('keeps settled remote model and results with zero rereads on unchanged focus return, and refreshes after credential change', async () => {
  const { rerender, resolve } = await openClassification(true);
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(screen.getByText('기존 진료 일정')).toBeVisible();

  mockFocused = false;
  await rerender();
  mockFocused = true;
  await rerender();

  expect(resolve).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(copy.providerResolving)).toBeNull();
  expect(screen.getByText('기존 진료 일정')).toBeVisible();

  // An authoritative credential mutation while covered invalidates and re-resolves on return.
  mockFocused = false;
  await rerender();
  let finishMutation!: () => void;
  await act(async () => {
    finishMutation = chatGPTCredentialMutation.begin();
  });
  await act(async () => {
    finishMutation();
  });
  expect(resolve).toHaveBeenCalledTimes(1);
  mockFocused = true;
  await rerender();

  await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
});
