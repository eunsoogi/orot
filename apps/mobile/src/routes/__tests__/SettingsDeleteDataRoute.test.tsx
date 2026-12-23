import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  AppState,
  DeviceEventEmitter,
  StyleSheet,
  TextInput,
} from 'react-native';
import { deferred } from '../../../test-support/deferred';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { LocalDataClearRefused } from '../../localDataClear/localDataClearActivity';
import {
  openLocalDataClear,
  reportsLocalDataClear,
} from '../../localDataClear/localDataClearSession';
import { withLocalDataClearRemount } from '../../localDataClear/withLocalDataClearRemount';
import { appColors } from '../../layout/appColors';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { SettingsDeleteDataRoute } from '../SettingsDeleteDataRoute';

jest.mock('../../memory/removeAllLocalDataWithMemory', () => ({
  removeAllLocalDataWithMemory: jest.fn(),
}));
const remove = jest.mocked(removeAllLocalDataWithMemory);
let alert: jest.SpyInstance;
let announce: jest.SpyInstance;
beforeEach(() => {
  openLocalDataClear();
  remove.mockReset();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
});
afterEach(() => {
  alert.mockRestore();
  announce.mockRestore();
});

const runningText = '지우는 중이에요.';
const announced = () => announce.mock.calls.map(([message]) => message);
const status = () => screen.queryByTestId('settings-delete-data-status');
const confirm = () => screen.queryByTestId('settings-delete-data-confirm');
const color = () => StyleSheet.flatten(status()?.props.style).color;
const canLeave = () =>
  jest.mocked(useNavigationLeaveStateRegistration).mock.calls.at(-1)?.[0]
    .canLeave;
async function deleteAll() {
  await fireEvent.press(confirm()!);
  await pressAlertButton(alert, 1);
  await act(async () => {});
}

const refused = (reason: LocalDataClearRefused['reason']) => () =>
  Promise.reject(new LocalDataClearRefused(reason));
const pendingText =
  '데이터를 지웠어요. 일부 파일은 아직 정리 중이에요. 앱을 다시 열면 마저 지워요.';

test.each([
  [
    '지우지 못했어요. 데이터는 그대로 있어요. 다시 시도해 주세요.',
    () => Promise.reject(new Error('synthetic')),
    { leave: true, again: true, tone: appColors.danger },
  ],
  [
    '녹음 중에는 지울 수 없어요. 녹음을 마친 뒤 다시 시도해 주세요.',
    refused('recording'),
    { leave: true, again: true, tone: appColors.warning },
  ],
  [
    '음성 대화 중에는 지울 수 없어요. 대화를 마친 뒤 다시 시도해 주세요.',
    refused('voice'),
    { leave: true, again: true, tone: appColors.warning },
  ],
  [
    '백업이나 복원이 진행 중이에요. 끝난 뒤 다시 시도해 주세요.',
    refused('backup'),
    { leave: true, again: true, tone: appColors.warning },
  ],
  [
    '모든 데이터를 지웠어요.',
    async () => ({ files: 'removed' as const }),
    { leave: true, again: false, tone: appColors.text },
  ],
  [
    pendingText,
    async () => ({ files: 'pending' as const }),
    { leave: true, again: false, tone: appColors.text },
  ],
  [
    pendingText,
    async () => ({ files: 'unsettled' as const }),
    { leave: false, again: true, tone: appColors.text },
  ],
])('says "%s"', async (text, outcome, { leave, again, tone }) => {
  remove.mockImplementation(outcome);
  const view = await render(<SettingsDeleteDataRoute />);
  expect(status()).toBeNull();
  await deleteAll();
  expect(status()).toHaveTextContent(text);
  expect(color()).toBe(tone);
  expect(announced()).toEqual([runningText, text]);
  await view.rerender(<SettingsDeleteDataRoute />);
  expect(announced()).toHaveLength(2);
  expect(canLeave()).toBe(leave);
  expect(Boolean(confirm())).toBe(again);
  if (again) {
    // Trying again and getting the same answer is a new result to announce.
    await deleteAll();
    expect(announced()).toEqual([runningText, text, runningText, text]);
  }
  // Settle an outcome that keeps the screen for the next test.
  remove.mockResolvedValue({ files: 'removed' });
  if (again) await deleteAll();
  await view.unmount();
});

test('keeps one deletion and its message through a return, a lock and a remount', async () => {
  const removal = deferred<{ files: 'removed' }>();
  remove.mockReturnValue(removal.promise);
  const typed = jest.fn();
  // An open form in the same app, as another tab would keep it.
  const TypedForm = () => {
    const [text, setText] = useState('');
    typed(text);
    return <TextInput onChangeText={setText} testID="open-form" value={text} />;
  };
  const App = withLocalDataClearRemount(() => (
    <>
      <TypedForm />
      <SettingsDeleteDataRoute />
    </>
  ));
  const view = await render(<App />);
  await fireEvent.changeText(screen.getByTestId('open-form'), 'synthetic text');
  await deleteAll();
  expect(status()).toHaveTextContent('지우는 중이에요.');
  expect(canLeave()).toBe(false);
  for (const phase of ['inactive', 'background', 'active'] as const) {
    await act(async () => {
      AppState.currentState = phase;
    });
    expect(status()).toHaveTextContent('지우는 중이에요.');
  }
  // The same screen mounted again shows the text but does not repeat it.
  await view.rerender(<App key="mounted again" />);
  expect(status()).toHaveTextContent(runningText);
  await fireEvent.changeText(screen.getByTestId('open-form'), 'synthetic text');
  expect(announced()).toEqual([runningText]);
  await act(async () => removal.resolve({ files: 'removed' }));
  expect(remove).toHaveBeenCalledTimes(1);
  expect(status()).toHaveTextContent('모든 데이터를 지웠어요.');
  // The screen that was mounted anew says so once, and never again.
  const said = [runningText, '모든 데이터를 지웠어요.'];
  expect(announced()).toEqual(said);
  for (const phase of ['inactive', 'background', 'active'] as const)
    await act(async () => {
      AppState.currentState = phase;
      DeviceEventEmitter.emit('ConversationExecutionChanged', {
        kind: 'protectedData',
        available: phase === 'active',
      });
    });
  expect(status()).toHaveTextContent('모든 데이터를 지웠어요.');
  expect(announced()).toEqual(said);
  // The remount took the typed text with it; nothing is left to save.
  expect(screen.getByTestId('open-form').props.value).toBe('');
  expect(typed).toHaveBeenLastCalledWith('');
  expect(reportsLocalDataClear()).toBe(true);

  await view.unmount();
  expect(reportsLocalDataClear()).toBe(false);
});
