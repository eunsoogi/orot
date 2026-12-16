import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { AppPill, appPillTones } from '../AppPill';
import { TitleBadgeLine } from '../TitleBadgeLine';
import { appColorPalettes, appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { appSpacing } from '../appSpacing';
import { appFontSizes } from '../appTypography';

/** WCAG relative luminance contrast of two `#rrggbb` colors. */
function contrastRatio(foreground: string, background: string): number {
  const luminance = (color: string) => {
    const [r, g, b] = [1, 3, 5].map(index => {
      const channel = parseInt(color.slice(index, index + 2), 16) / 255;
      return channel <= 0.03928
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [high, low] = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  );
  return (high! + 0.05) / (low! + 0.05);
}

test('both pill tones keep small text at 4.5:1 or more in light and dark', () => {
  // The tones name the tokens; the ratios are computed from their hex values.
  expect(appPillTones).toEqual({
    filled: { background: 'primarySoft', text: 'primaryText' },
    neutral: { background: 'background', text: 'secondary' },
  });
  for (const scheme of ['light', 'dark'] as const) {
    const palette = appColorPalettes[scheme];
    for (const tone of Object.values(appPillTones))
      expect(
        contrastRatio(palette[tone.text], palette[tone.background]),
      ).toBeGreaterThanOrEqual(4.5);
  }
});

test('a pill is plain, wrapping text with the shared capsule tokens', async () => {
  await render(<AppPill label="음성 통화" tone="filled" testID="pill" />);
  const pill = screen.getByTestId('pill');
  expect(pill.type).toBe('Text');
  expect(pill).toHaveTextContent('음성 통화');
  // Not a control: no role, no press handler, no line limit.
  expect(pill.props.accessibilityRole).toBeUndefined();
  expect(pill.props.onPress).toBeUndefined();
  expect(pill.props.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(pill.props.style)).toEqual({
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    color: appColors.primaryText,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
  });
});

test('TitleBadgeLine draws its badge with the shared neutral pill, unchanged', async () => {
  await render(
    <TitleBadgeLine badge="오늘">
      <Text>제목</Text>
    </TitleBadgeLine>,
  );
  const badge = screen.getByTestId('app-pill');
  expect(badge).toHaveTextContent('오늘');
  // The exact style the badge had before it moved to the shared pill.
  expect(StyleSheet.flatten(badge.props.style)).toEqual({
    backgroundColor: appColors.background,
    borderRadius: appRadii.full,
    color: appColors.secondary,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
  });
});

test('TitleBadgeLine without a badge renders only its title', async () => {
  await render(
    <TitleBadgeLine>
      <Text>제목</Text>
    </TitleBadgeLine>,
  );
  expect(screen.queryByTestId('app-pill')).toBeNull();
  expect(screen.getByText('제목')).toBeTruthy();
});
