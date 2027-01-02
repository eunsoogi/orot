import { renderHook } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { resolveAppColors, useResolvedAppColors } from '../appColors';
import { appRadii } from '../appRadii';
import { appSpacing } from '../appSpacing';
import { appFontSizes, appLineHeights, appTypography } from '../appTypography';
import { hubSpacing } from '../hubSpacing';
import {
  pageHeadingHorizontalInset,
  pageHeadingStyles,
} from '../pageHeadingPresentation';

const hex = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/;

describe('shared design tokens', () => {
  it('keeps existing hub and page heading geometry on the shared spacing scale', () => {
    expect(hubSpacing).toEqual({
      horizontal: appSpacing.xl,
      item: appSpacing.lg,
      top: appSpacing.xxl,
      bottom: appSpacing.xxxl,
    });
    expect(hubSpacing).toEqual({
      horizontal: 20,
      item: 16,
      top: 24,
      bottom: 32,
    });
    expect(pageHeadingHorizontalInset).toBe(20);
    expect(pageHeadingStyles.inset.paddingTop).toBe(24);
    expect(pageHeadingStyles.title.fontSize).toBe(34);
  });

  it('leaves Dynamic Type scaling to AppText', () => {
    for (const preset of Object.values(appTypography)) {
      expect(preset).not.toHaveProperty('allowFontScaling');
      expect(preset).not.toHaveProperty('maxFontSizeMultiplier');
    }
  });

  it('gives every preset room for Korean text at large sizes', () => {
    // Body and subtitles keep 1.25x leading; display titles from 28pt follow the iOS 1.2x ratio.
    for (const preset of Object.values(appTypography)) {
      const ratio = preset.fontSize >= 28 ? 1.2 : 1.25;
      expect(preset.lineHeight).toBeGreaterThanOrEqual(preset.fontSize * ratio);
    }
    for (const [name, size] of Object.entries(appFontSizes))
      expect(
        appLineHeights[name as keyof typeof appLineHeights],
      ).toBeGreaterThan(size);
  });

  it('keeps spacing on a 2pt grid and corner radii non-negative', () => {
    for (const value of Object.values(appSpacing)) expect(value % 2).toBe(0);
    for (const value of Object.values(appRadii))
      expect(value).toBeGreaterThanOrEqual(0);
  });
});

describe('resolved app colors', () => {
  it('returns hex strings for every token in both appearances', () => {
    const light = resolveAppColors('light');
    const dark = resolveAppColors('dark');
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
    expect(Object.keys(light)).toHaveLength(25);
    for (const value of [...Object.values(light), ...Object.values(dark)])
      expect(value).toMatch(hex);
    expect(dark.background).toBe('#000000');
    expect(light.background).toBe('#f2f4f6');
    expect(light).toMatchObject({
      chartBackground: '#ffffff',
      chartPlotBackground: '#ffffff',
    });
    expect(dark).toMatchObject({
      chartBackground: '#0f172a',
      chartPlotBackground: '#111827',
    });
  });

  it('follows the system appearance', async () => {
    const scheme = jest.spyOn(ReactNative, 'useColorScheme');
    scheme.mockReturnValue('dark');
    expect(
      (await renderHook(() => useResolvedAppColors())).result.current,
    ).toBe(resolveAppColors('dark'));
    scheme.mockReturnValue('light');
    expect(
      (await renderHook(() => useResolvedAppColors())).result.current,
    ).toBe(resolveAppColors('light'));
    scheme.mockRestore();
  });
});
