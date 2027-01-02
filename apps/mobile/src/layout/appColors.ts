import { DynamicColorIOS, Platform, useColorScheme } from 'react-native';

/** Light and dark product colors keep shared screens visually consistent. */
export const appColorPalettes = {
  light: {
    primary: '#3182f6',
    primaryAction: '#1b64da',
    onPrimary: '#ffffff',
    primaryText: '#1b64da',
    primarySoft: '#e8f3ff',
    green: '#268667',
    greenSoft: '#e5f5ed',
    pink: '#ce5b83',
    pinkSoft: '#fbeaf0',
    purple: '#8266be',
    purpleSoft: '#f0eaf9',
    warning: '#704800',
    warningSurface: '#fff4d6',
    danger: '#8a1c1c',
    dangerSurface: '#fde8e8',
    dangerAction: '#b3261e',
    onDanger: '#ffffff',
    background: '#f2f4f6',
    surface: '#ffffff',
    // Preserve the historical chart canvas rather than substituting card colours.
    chartBackground: '#ffffff',
    chartPlotBackground: '#ffffff',
    overviewWidgetSurface: '#ffffffe8',
    text: '#191f28',
    secondary: '#5e6875',
    border: '#e5e8eb',
  },
  dark: {
    primary: '#3182f6',
    primaryAction: '#1b64da',
    onPrimary: '#ffffff',
    primaryText: '#9fc2ff',
    primarySoft: '#18365a',
    green: '#87d5b5',
    greenSoft: '#173c30',
    pink: '#f2a7c1',
    pinkSoft: '#482a37',
    purple: '#c2adea',
    purpleSoft: '#352a49',
    warning: '#ffd89e',
    warningSurface: '#3a2d18',
    danger: '#ffb4ab',
    dangerSurface: '#48211f',
    dangerAction: '#b3261e',
    onDanger: '#ffffff',
    // Only the shared canvas turns black; cards and overlays retain their own fills.
    background: '#000000',
    surface: '#1c222a',
    chartBackground: '#0f172a',
    chartPlotBackground: '#111827',
    overviewWidgetSurface: '#1c222ae8',
    text: '#f2f4f6',
    secondary: '#a1acb8',
    border: '#38424e',
  },
} as const;

type AppearanceColor = Exclude<
  keyof typeof appColorPalettes.light,
  'primary' | 'primaryAction' | 'onPrimary' | 'dangerAction' | 'onDanger'
>;

function systemColor(token: AppearanceColor) {
  const light = appColorPalettes.light[token];
  const dark = appColorPalettes.dark[token];

  // UIKit dynamic colors follow system appearance without per-screen JS state.
  return Platform.OS === 'ios' ? DynamicColorIOS({ light, dark }) : light;
}

/** Dynamic tokens follow iOS appearance while non-iOS platforms use light colors. */
export const appColors = {
  primary: appColorPalettes.light.primary,
  // Filled actions use a deeper blue so their white labels remain readable.
  primaryAction: appColorPalettes.light.primaryAction,
  onPrimary: appColorPalettes.light.onPrimary,
  primaryText: systemColor('primaryText'),
  primarySoft: systemColor('primarySoft'),
  green: systemColor('green'),
  greenSoft: systemColor('greenSoft'),
  pink: systemColor('pink'),
  pinkSoft: systemColor('pinkSoft'),
  purple: systemColor('purple'),
  purpleSoft: systemColor('purpleSoft'),
  warning: systemColor('warning'),
  warningSurface: systemColor('warningSurface'),
  danger: systemColor('danger'),
  dangerSurface: systemColor('dangerSurface'),
  dangerAction: appColorPalettes.light.dangerAction,
  onDanger: appColorPalettes.light.onDanger,
  background: systemColor('background'),
  surface: systemColor('surface'),
  chartBackground: systemColor('chartBackground'),
  chartPlotBackground: systemColor('chartPlotBackground'),
  // Let the widget backdrop show through without dimming contents or controls.
  overviewWidgetSurface: systemColor('overviewWidgetSurface'),
  text: systemColor('text'),
  secondary: systemColor('secondary'),
  border: systemColor('border'),
} as const;

export type AppColorToken = keyof typeof appColorPalettes.light;
export type ResolvedAppColors = Record<AppColorToken, string>;

/** Returns hex strings for APIs that cannot consume DynamicColorIOS objects (SVG, Animated, charts). */
export function resolveAppColors(scheme: 'light' | 'dark'): ResolvedAppColors {
  return appColorPalettes[scheme];
}

/** Follows the system appearance and returns hex strings for string-only color APIs. */
export function useResolvedAppColors(): ResolvedAppColors {
  return resolveAppColors(useColorScheme() === 'dark' ? 'dark' : 'light');
}
