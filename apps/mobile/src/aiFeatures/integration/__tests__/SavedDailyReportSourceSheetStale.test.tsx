import '../../../../test-support/mocks/conversationExecution';
import { fireEvent, screen } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import {
  mount,
  sheetID,
} from '../testSupport/savedDailyReportSourceSheetFixture';

const phase = AppState.currentState;
const platform = Platform.OS;
// The fixture drives native layout; do not let the fallback race the test.
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  AppState.currentState = phase;
  Platform.OS = platform;
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

const body = /Synthetic saved analysis/;
const button = '기록 출처 확인';
const shown = () => {
  expect(screen.getByText(body)).toBeTruthy();
  expect(screen.getByText(button)).toBeTruthy();
};

/** A saved daily report card (here reopened) stays as saved when a cited record
 * was edited after saving (72 -> 109): the source panel reports the sources
 * as unavailable, and the body and source button stay right after the tap,
 * on the next render, after the panel closes and on reopen. */
test('a changed source closes only the panel; the saved card body and button stay', async () => {
  const f = await mount();
  await f.tap();
  await f.settle({ status: 'stale' });
  shown();
  expect(screen.getByTestId('ai-feature-source-unavailable')).toBeVisible();
  await f.rerender();
  shown();
  await fireEvent.press(
    screen.getByTestId('conversation-personal-source-close'),
  );
  expect(screen.queryByTestId(sheetID)).toBeNull();
  shown();
  await f.rerender();
  shown();
  await f.reopen();
  expect(await screen.findByText(body)).toBeTruthy();
  expect(screen.getByText(button)).toBeTruthy();
  expect(f.opened).not.toHaveBeenCalled();
  expect(f.start).not.toHaveBeenCalled();
});

/** Unchanged policy: a deleted report is withdrawn. (A deletion notice
 * hiding at once: ConversationSavedReportMessage.test.) */
test('a deleted report from the source panel is still withdrawn', async () => {
  const f = await mount();
  await f.tap();
  await f.settle({ status: 'deleted' });
  expect(screen.queryByText(body)).toBeNull();
});
