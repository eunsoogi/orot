import { requestSharedBack } from '../test-support/requestSharedBack';
import {
  key,
  mockNotifyAppearance,
  mountDisplayMode,
  resetDisplayMode,
} from '../test-support/appDisplayModeFixture';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Appearance, Settings, StyleSheet } from 'react-native';
import { appColorPalettes } from '../src/layout/appColors';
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

  await openDisplayMode();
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
});

it('uses the default for unknown storage and chooses layout from the measured lane width', async () => {
  stored = { mode: 'legacy' };
  await openDisplayMode();
  const options = screen.getByTestId('display-mode-options');
  expect(
    within(options).getByRole('radio', { name: '시스템', checked: true }),
  ).toBeVisible();
  expect(Settings.set).not.toHaveBeenCalled();
  for (const [width, direction] of [
    [280, 'row'],
    [540, 'row'],
    [216, 'column'],
  ] as const) {
    await fireEvent(options, 'layout', { nativeEvent: { layout: { width } } });
    expect(
      StyleSheet.flatten(screen.getByTestId('display-mode-options').props.style)
        .flexDirection,
    ).toBe(direction);
  }
});

it('stacks all choices at large text sizes and preserves each preview palette when the app changes appearance', async () => {
  jest.mocked(require('react-native').useWindowDimensions).mockReturnValue({
    width: 640,
    height: 844,
    scale: 3,
    fontScale: 1.5,
  });
  await openDisplayMode();
  const options = screen.getByTestId('display-mode-options');
  await fireEvent(options, 'layout', {
    nativeEvent: { layout: { width: 540 } },
  });
  expect(screen.getByTestId('display-mode-options')).toHaveStyle({
    flexDirection: 'column',
  });
  const expectedPreviews = [
    ['시스템', ['light', 'dark']],
    ['라이트 모드', ['light']],
    ['다크 모드', ['dark']],
  ] as const;
  for (const [selected] of expectedPreviews) {
    await fireEvent.press(
      within(options).getByRole('radio', { name: selected }),
    );
    expect(within(options).getAllByRole('radio', { checked: true })).toEqual([
      within(options).getByRole('radio', { name: selected }),
    ]);
    // Explicit choices must leave the thumbnails independent of the active palette.
    for (const [label, schemes] of expectedPreviews) {
      const option = within(
        within(options).getByRole('radio', { name: label }),
      );
      const previews = option.getAllByTestId(/^display-preview-/, {
        includeHiddenElements: true,
      });
      expect(previews.map(preview => preview.props.testID)).toEqual(
        schemes.map(scheme => `display-preview-${scheme}`),
      );
      schemes.forEach((scheme, index) => {
        expect(previews[index]).toHaveStyle({
          backgroundColor: appColorPalettes[scheme].background,
        });
      });
    }
  }
});
