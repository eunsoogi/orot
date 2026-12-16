import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as workflow from '../classificationWorkflow';
import {
  calendarSyncState,
  event,
  renderScreen,
  repository,
  result,
} from '../testSupport/MedicalAppointmentClassificationScreenTestFixtures';

const importAction = () => screen.getByTestId('medical-appointment-import');
afterEach(() => jest.restoreAllMocks());

test('classifies every event before automatically saving only confirmed medical results', async () => {
  const events = ['의료 일정', '비의료 일정', '불확실 일정', '미분류 일정'].map(
    (title, index) => event(`event-${index}`, title, '2035-06-02'),
  );
  const appointments = repository();
  let finish!: (value: workflow.ClassificationRunResult) => void;
  const classify = jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockImplementation(async input => {
      input.onProgress?.({
        ...result(events.slice(0, 1)),
        status: 'partial',
        totalBatches: 2,
      });
      return new Promise(resolve => {
        finish = resolve;
      });
    });
  await renderScreen([events], appointments);
  await fireEvent.press(importAction());
  await waitFor(() => expect(classify).toHaveBeenCalled());
  expect(classify.mock.calls[0][0].events).toEqual(events);
  expect(appointments.confirmCalendarEvent).not.toHaveBeenCalled();
  expect(screen.getByRole('progressbar').props.accessibilityValue.now).toBe(25);
  expect(screen.queryByText('의료 일정')).toBeNull();
  expect(screen.queryByTestId('medical-appointment-results')).toBeNull();
  expect(screen.queryByText('선택한 AI로 분류')).toBeNull();
  const classified = result(events, [
    'medical',
    'non_medical',
    'uncertain',
    undefined,
  ]);
  // A stale classification field cannot make an explicitly unclassified candidate eligible.
  await act(async () =>
    finish({
      ...classified,
      candidates: classified.candidates.map((candidate, index) =>
        index === 3
          ? { ...candidate, status: 'unclassified', classification: 'medical' }
          : candidate,
      ),
    }),
  );
  await waitFor(() =>
    expect(appointments.confirmCalendarEvent).toHaveBeenCalledTimes(1),
  );
  expect(appointments.confirmCalendarEvent).toHaveBeenCalledWith(events[0]);
  expect(screen.getByText('의료 일정')).toBeTruthy();
  for (const title of ['비의료 일정', '불확실 일정', '미분류 일정'])
    expect(screen.queryByText(title)).toBeNull();
  expect(
    screen.queryByTestId('medical-appointment-save-calendar-candidate-1'),
  ).toBeNull();
});

test('automatically saves both same-title recurring occurrences with their exact dates', async () => {
  const first = event('recurring-event', '치과 진료', '2035-06-02');
  const second = event('recurring-event', '치과 진료', '2035-06-03');
  jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockResolvedValue(result([first, second]));
  const appointments = repository();
  const { bridge } = await renderScreen([[first, second]], appointments);
  await fireEvent.press(importAction());
  await waitFor(() =>
    expect(appointments.confirmCalendarEvent).toHaveBeenCalledTimes(2),
  );
  expect(appointments.confirmCalendarEvent).toHaveBeenNthCalledWith(1, first);
  expect(appointments.confirmCalendarEvent).toHaveBeenNthCalledWith(2, second);
  // Both occurrences can share a page; each row must still open its own exact dates.
  expect(screen.getAllByText('치과 진료')).toHaveLength(2);
  const rows = screen.getAllByTestId('classification-result-row');
  await fireEvent.press(rows[0]);
  expect(screen.getByTestId('classification-detail-fields')).toHaveTextContent(
    /2035년 6월 2일 09:00–10:00 Asia\/Seoul/,
  );
  await fireEvent.press(screen.getByTestId('classification-detail-back'));
  await fireEvent.press(screen.getAllByTestId('classification-result-row')[1]);
  expect(screen.getByTestId('classification-detail-fields')).toHaveTextContent(
    /2035년 6월 3일 09:00–10:00 Asia\/Seoul/,
  );
  expect(bridge.findEvent).toHaveBeenCalledWith(
    'recurring-event',
    second.calendarEventSnapshot.occurrenceDate,
    null,
  );
});

test('blocks another import while a medical save is pending and confirms success only afterward', async () => {
  const first = event('first', 'A 진료', '2035-06-02');
  const next = event('next', 'B 진료', '2035-06-03');
  let finish!: () => void;
  const pending = new Promise<void>(resolve => {
    finish = resolve;
  });
  const appointments = repository(() => pending);
  jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockResolvedValue(result([first]));
  const { bridge } = await renderScreen([[first], [next]], appointments);
  await fireEvent.press(importAction());
  await waitFor(() =>
    expect(appointments.confirmCalendarEvent).toHaveBeenCalledWith(first),
  );
  expect(screen.queryByTestId('medical-appointment-import')).toBeNull();
  expect(screen.getByRole('progressbar').props.accessibilityValue.now).toBe(
    100,
  );
  expect(screen.queryByText('일정을 저장했습니다.')).toBeNull();
  expect(screen.queryByText('A 진료')).toBeNull();
  expect(bridge.requestAccessAndListUpcomingEvents).not.toHaveBeenCalled();
  expect(screen.queryByText('B 진료')).toBeNull();
  await act(async () => finish());
  await waitFor(() => expect(importAction()).not.toBeDisabled());
  expect(screen.getByText('진료 일정 1건을 가져왔어요.')).toBeTruthy();
  expect(appointments.confirmCalendarEvent).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('classification-result-row'));
  expect(screen.getByTestId('classification-detail-fields')).toHaveTextContent(
    /일정을 저장했습니다\./,
  );
});

test('uses the latest synced events when the user starts another classification', async () => {
  const first = event('first', '기존 진료', '2035-06-02');
  const next = event('next', '새 진료', '2035-06-03');
  const appointments = repository();
  const classify = jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockImplementation(async input => result(input.events));
  const { updateCalendarSync } = await renderScreen(
    [[first], [next]],
    appointments,
  );
  await fireEvent.press(importAction());
  await waitFor(() => expect(importAction()).not.toBeDisabled());
  expect(
    screen.getByRole('button', { name: /일정 1건 분류 완료/ }),
  ).toBeTruthy();
  expect(screen.getByText('기존 진료')).toBeTruthy();
  await updateCalendarSync(calendarSyncState([next]));
  await fireEvent.press(importAction());
  expect(screen.getByTestId('medical-appointment-confirmation')).toBeTruthy();
  await fireEvent.press(importAction());
  await waitFor(() =>
    expect(appointments.confirmCalendarEvent).toHaveBeenCalledWith(next),
  );
  expect(classify).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ events: [next] }),
  );
  expect(screen.queryByText('기존 진료')).toBeNull();
  expect(screen.getByText('새 진료')).toBeTruthy();
});
