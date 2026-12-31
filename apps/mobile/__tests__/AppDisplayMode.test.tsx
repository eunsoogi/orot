import {
  mountDisplayMode,
  resetDisplayMode,
} from '../test-support/appDisplayModeFixture';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { Settings, StyleSheet } from 'react-native';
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
