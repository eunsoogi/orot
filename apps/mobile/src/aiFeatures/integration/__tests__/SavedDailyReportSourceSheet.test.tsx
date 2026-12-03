import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { AppState, Platform, Text } from 'react-native';
import type { ReactNode } from 'react';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import {
  baseResult,
  fresh,
  loadingID,
  mount,
  sheetID,
} from '../testSupport/savedDailyReportSourceSheetFixture';

jest.mock('../../../ragConversation/conversationExecutionNative');
jest.mock(
  '../../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface: ({
      children,
    }: {
      children: ReactNode;
    }) => children,
  }),
);
const phase = AppState.currentState;
const platform = Platform.OS;
afterEach(() => {
  AppState.currentState = phase;
  Platform.OS = platform;
  jest.useRealTimers();
  jest.clearAllMocks();
  jest.restoreAllMocks();
});
test.each(['initial', 'return', 'new database'])(
  'the source sheet admits a new handoff only for the current owner: %s',
  async scenario => {
    jest.useFakeTimers();
    const f = await mount();
    const pressAt = Date.now();
    await f.tap();
    expect(Date.now()).toBe(pressAt);
    await act(() => jest.advanceTimersByTime(1_250));
    expect(screen.getByTestId(loadingID)).toBeVisible();
    expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
    let owner = true;
    await f.settle({ ...baseResult, presentationOwnerCurrent: () => owner });
    const member = screen.getByText('기록 출처 1 열기');
    if (scenario !== 'initial') {
      await f.move('background');
      owner = scenario !== 'new database';
      if (owner) f.waitForProof();
      await f.move('active');
      if (!owner) {
        expect(screen.queryByTestId(sheetID)).toBeNull();
        expect(f.opened).not.toHaveBeenCalled();
        return;
      }
      expect(screen.getByText('기록 출처 1 열기')).toBe(member);
      expect(member).toBeDisabled();
      await f.move('background');
      await f.move('active');
      expect(member).toBeEnabled();
    }
    expect(Date.now() - pressAt).toBe(1_250);
    expect(screen.queryByTestId(loadingID)).toBeNull();
    const dismiss = screen.getByTestId(sheetID).props.onDismiss;
    await fireEvent.press(screen.getByText('기록 출처 1 열기'));
    expect(f.opened).not.toHaveBeenCalled();
    expect(f.resolve).toHaveBeenCalledTimes(2);
    await act(() => {
      dismiss();
      dismiss();
    });
    expect(f.opened.mock.calls).toEqual([[fresh]]);
    expect(f.resolve).toHaveBeenCalledTimes(3);
    expect(f.start).not.toHaveBeenCalled();
  },
);
test.each(['close', 'lock', 'deletion', 'replacement', 'route'] as const)(
  '%s retires the exact held presentation before any links can surface',
  async reason => {
    const f = await mount();
    await f.tap();
    if (reason === 'close')
      await fireEvent.press(
        screen.getByTestId('conversation-personal-source-close'),
      );
    else if (reason === 'lock') await f.lock();
    else if (reason === 'deletion') await act(() => notifyLocalSourceDeleted());
    else if (reason === 'replacement') await f.replace();
    else await f.leave();
    expect(f.signal()?.aborted).toBe(true);
    await f.settle();
    expect(screen.queryByTestId(sheetID)).toBeNull();
    expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
    expect(f.opened).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
  },
);
test('an eligible sheet shows unavailability instead of a source when resolution fails', async () => {
  const f = await mount();
  await f.tap();
  await f.settle({ status: 'unavailable' });
  expect(screen.getByTestId('ai-feature-source-unavailable')).toBeVisible();
  expect(screen.queryByText('기록 출처 1 열기')).toBeNull();
  expect(f.opened).not.toHaveBeenCalled();
});
test('a selected member cannot hand off after lock before native dismissal', async () => {
  const f = await mount();
  await f.tap();
  await f.settle();
  const dismiss = screen.getByTestId(sheetID).props.onDismiss;
  await fireEvent.press(screen.getByText('기록 출처 1 열기'));
  await f.lock();
  await act(() => dismiss());
  expect(f.resolve).toHaveBeenCalledTimes(2);
  expect(f.opened).not.toHaveBeenCalled();
});
test('an opt-in read status is a descendant of the active source sheet', async () => {
  jest.useFakeTimers();
  const marker = 'saved-report-source-held-read';
  const f = await mount(<Text testID={marker}>Held source read</Text>);
  expect(screen.queryByTestId(marker)).toBeNull();
  await f.tap();
  expect(within(screen.getByTestId(sheetID)).getByTestId(marker)).toBeVisible();
  await fireEvent.press(
    screen.getByTestId('conversation-personal-source-close'),
  );
  expect(screen.queryByTestId(marker)).toBeNull();
  await f.settle();
});

test('a replaced database retires a pending handoff and permits reopening', async () => {
  const f = await mount();
  await f.tap();
  let owner = true;
  await f.settle({ ...baseResult, presentationOwnerCurrent: () => owner });
  let finish!: (result: typeof baseResult) => void;
  f.resolve.mockImplementationOnce(
    async () =>
      new Promise(done => {
        finish = done;
      }),
  );
  const dismiss = screen.getByTestId(sheetID).props.onDismiss;
  await fireEvent.press(screen.getByText('기록 출처 1 열기'));
  await act(() => dismiss());
  expect(f.resolve).toHaveBeenCalledTimes(3);
  owner = false;
  await act(() => finish(baseResult));
  expect(f.opened).not.toHaveBeenCalled();
  expect(f.signal()?.aborted).toBe(true);

  await f.tap();
  await f.settle({ ...baseResult, presentationOwnerCurrent: () => true });
  expect(screen.getByText('기록 출처 1 열기')).toBeEnabled();
});

test('old native dismissal cannot keep or retire the replacement sheet', async () => {
  const f = await mount();
  await f.tap();
  let owner = true;
  await f.settle({ ...baseResult, presentationOwnerCurrent: () => owner });
  const dismiss = screen.getByTestId(sheetID).props.onDismiss;
  await fireEvent.press(screen.getByText('기록 출처 1 열기'));
  owner = false;
  await act(() => dismiss());
  expect(f.opened).not.toHaveBeenCalled();
  expect(f.resolve).toHaveBeenCalledTimes(2);
  expect(f.signal()?.aborted).toBe(true);

  await f.tap();
  await f.settle({ ...baseResult, presentationOwnerCurrent: () => true });
  const member = screen.getByText('기록 출처 1 열기');
  await act(() => dismiss());
  expect(screen.getByText('기록 출처 1 열기')).toBe(member);
  expect(f.signal()?.aborted).toBe(false);
});

test('late handoff completion cannot close an already reopened sheet', async () => {
  const f = await mount();
  await f.tap();
  let owner = true;
  await f.settle({ ...baseResult, presentationOwnerCurrent: () => owner });
  let finish!: (result: typeof baseResult) => void;
  f.resolve.mockImplementationOnce(
    async () =>
      new Promise(done => {
        finish = done;
      }),
  );
  const dismiss = screen.getByTestId(sheetID).props.onDismiss;
  await fireEvent.press(screen.getByText('기록 출처 1 열기'));
  await act(() => dismiss());
  expect(f.resolve).toHaveBeenCalledTimes(3);

  owner = false;
  await act(() => dismiss());
  await f.tap();
  await f.settle({ ...baseResult, presentationOwnerCurrent: () => true });
  const member = screen.getByText('기록 출처 1 열기');

  await act(() => finish(baseResult));
  expect(f.opened).not.toHaveBeenCalled();
  expect(screen.getByText('기록 출처 1 열기')).toBe(member);
  expect(f.signal()?.aborted).toBe(false);
});
