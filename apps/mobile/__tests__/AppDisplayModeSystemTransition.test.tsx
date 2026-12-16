import { requestSharedBack } from '../test-support/requestSharedBack';
import {
  key,
  mockNotifyAppearance,
  mountDisplayMode,
  resetDisplayMode,
} from '../test-support/appDisplayModeFixture';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Appearance, Settings } from 'react-native';

let stored: unknown;
let system: 'light' | 'dark';
beforeEach(() => {
  stored = undefined;
  system = 'light';
  resetDisplayMode({
    system: () => system,
    read: () => stored,
    store: value => {
      stored = value;
    },
  });
});
async function openDisplayMode() {
  const mounted = await mountDisplayMode();
  expect(screen.getByRole('header', { name: '화면 모드' })).toBeVisible();
  return mounted;
}

it('persists rapid exclusive selections, reopens its route and returns to live system appearance', async () => {
  const first = await openDisplayMode();
  const options = () => screen.getByTestId('display-mode-options');
  const radio = (label: string) =>
    within(options()).getByRole('radio', { name: label });
  const checked = (label: string) =>
    expect(within(options()).getAllByRole('radio', { checked: true })).toEqual([
      radio(label),
    ]);
  const scheme = (color: string) =>
    expect(screen.getByTestId('current-app-color-scheme')).toHaveTextContent(
      color,
    );
  checked('시스템');
  expect(Settings.set).not.toHaveBeenCalled();
  expect(Appearance.setColorScheme).not.toHaveBeenCalled();
  await act(() => {
    system = 'dark';
    mockNotifyAppearance();
  });
  scheme('dark');
  for (const [label, value] of [
    ['라이트 모드', 'light'],
    ['다크 모드', 'dark'],
    ['라이트 모드', 'light'],
  ]) {
    await fireEvent.press(radio(label));
    checked(label);
    scheme(value);
  }
  expect(jest.mocked(Appearance.setColorScheme).mock.calls).toEqual([
    ['light'],
    ['dark'],
    ['light'],
  ]);
  await act(() => {
    system = 'light';
    mockNotifyAppearance();
    system = 'dark';
    mockNotifyAppearance();
  });
  scheme('light');
  expect(stored).toBe('light');
  await requestSharedBack();
  expect(screen.getByRole('button', { name: '화면 모드' })).toBeVisible();
  await first.unmount();

  const second = await openDisplayMode();
  checked('라이트 모드');
  await fireEvent.press(radio('시스템'));
  checked('시스템');
  expect(Settings.set).toHaveBeenLastCalledWith({ [key]: 'system' });
  expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('auto');
  scheme('dark');
  await act(() => {
    system = 'light';
    mockNotifyAppearance();
  });
  scheme('light');
  await fireEvent.press(radio('다크 모드'));
  await act(() => {
    system = 'dark';
    mockNotifyAppearance();
    system = 'light';
    mockNotifyAppearance();
  });
  scheme('dark');
  await fireEvent.press(radio('시스템'));
  await screen.findByRole('radio', { name: '시스템', checked: true });
  await second.unmount();
  await openDisplayMode();
  checked('시스템');
  await act(() => {
    system = 'dark';
    mockNotifyAppearance();
  });
  scheme('dark');
});
