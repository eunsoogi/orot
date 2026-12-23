import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Alert, AppState, TextInput } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { LocalDataClearRefused } from '../../localDataClear/localDataClearActivity';
import {
  openLocalDataClear,
  reportsLocalDataClear,
} from '../../localDataClear/localDataClearSession';
import { withLocalDataClearRemount } from '../../localDataClear/withLocalDataClearRemount';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { SettingsDeleteDataRoute } from '../SettingsDeleteDataRoute';

jest.mock('../../memory/removeAllLocalDataWithMemory', () => ({
  removeAllLocalDataWithMemory: jest.fn(),
}));
const remove = jest.mocked(removeAllLocalDataWithMemory);
let alert: jest.SpyInstance;
beforeEach(() => {
  openLocalDataClear();
  remove.mockReset();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alert.mockRestore());

const status = () => screen.queryByTestId('settings-delete-data-status');
const confirm = () => screen.queryByTestId('settings-delete-data-confirm');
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
    { leave: true, again: true },
  ],
  [
    '녹음 중에는 지울 수 없어요. 녹음을 마친 뒤 다시 시도해 주세요.',
    refused('recording'),
    { leave: true, again: true },
  ],
  [
    '음성 대화 중에는 지울 수 없어요. 대화를 마친 뒤 다시 시도해 주세요.',
    refused('voice'),
    { leave: true, again: true },
  ],
  [
    '백업이나 복원이 진행 중이에요. 끝난 뒤 다시 시도해 주세요.',
    refused('backup'),
    { leave: true, again: true },
  ],
  [
    '모든 데이터를 지웠어요.',
    async () => ({ files: 'removed' as const }),
    { leave: true, again: false },
  ],
  [
    pendingText,
    async () => ({ files: 'pending' as const }),
    { leave: true, again: false },
  ],
  [
    pendingText,
    async () => ({ files: 'unsettled' as const }),
    { leave: false, again: true },
  ],
])('says "%s"', async (text, outcome, { leave, again }) => {
  remove.mockImplementation(outcome);
  const view = await render(<SettingsDeleteDataRoute />);
  expect(status()).toBeNull();
  await deleteAll();
  expect(status()).toHaveTextContent(text);
  expect(canLeave()).toBe(leave);
  expect(Boolean(confirm())).toBe(again);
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
  await act(async () => removal.resolve({ files: 'removed' }));
  expect(remove).toHaveBeenCalledTimes(1);
  expect(status()).toHaveTextContent('모든 데이터를 지웠어요.');
  // The remount took the typed text with it; nothing is left to save.
  expect(screen.getByTestId('open-form').props.value).toBe('');
  expect(typed).toHaveBeenLastCalledWith('');
  expect(reportsLocalDataClear()).toBe(true);

  await view.unmount();
  expect(reportsLocalDataClear()).toBe(false);
});
