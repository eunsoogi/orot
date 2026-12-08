import type { TextStyle } from 'react-native';

/** Shared type scale; AppText still owns the default color and Dynamic Type scaling. */
export const appFontSizes = {
  micro: 11,
  caption: 12,
  footnote: 13,
  subhead: 14,
  callout: 15,
  body: 16,
  headline: 17,
  title3: 18,
  title2: 20,
  title1: 22,
  sectionLarge: 24,
  heading: 28,
  screenTitle: 30,
  pageTitle: 34,
  display: 38,
} as const;

export const appLineHeights = {
  micro: 15,
  caption: 16,
  footnote: 18,
  subhead: 20,
  callout: 22,
  body: 24,
  headline: 24,
  title3: 24,
  title2: 26,
  title1: 28,
  sectionLarge: 30,
  heading: 34,
  screenTitle: 38,
  pageTitle: 42,
  display: 46,
} as const;

export const appFontWeights = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
} as const;

/** Text presets; spread them into a style and override only what a screen needs. */
export const appTypography = {
  micro: { fontSize: appFontSizes.micro, lineHeight: appLineHeights.micro },
  microStrong: {
    fontSize: appFontSizes.micro,
    lineHeight: appLineHeights.micro,
    fontWeight: appFontWeights.semibold,
  },
  caption: {
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.caption,
  },
  captionStrong: {
    fontSize: appFontSizes.caption,
    lineHeight: appLineHeights.caption,
    fontWeight: appFontWeights.semibold,
  },
  footnote: {
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
  },
  footnoteStrong: {
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
    fontWeight: appFontWeights.semibold,
  },
  subhead: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  subheadStrong: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    fontWeight: appFontWeights.semibold,
  },
  callout: {
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  calloutStrong: {
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
    fontWeight: appFontWeights.semibold,
  },
  body: { fontSize: appFontSizes.body, lineHeight: appLineHeights.body },
  bodyCompact: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
  },
  bodyStrong: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
    fontWeight: appFontWeights.semibold,
  },
  headline: {
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.headline,
    fontWeight: appFontWeights.semibold,
  },
  title3: {
    fontSize: appFontSizes.title3,
    lineHeight: appLineHeights.title3,
    fontWeight: appFontWeights.semibold,
  },
  title2: {
    fontSize: appFontSizes.title2,
    lineHeight: appLineHeights.title2,
    fontWeight: appFontWeights.bold,
  },
  title1: {
    fontSize: appFontSizes.title1,
    lineHeight: appLineHeights.title1,
    fontWeight: appFontWeights.bold,
  },
  sectionLarge: {
    fontSize: appFontSizes.sectionLarge,
    lineHeight: appLineHeights.sectionLarge,
    fontWeight: appFontWeights.bold,
  },
  heading: {
    fontSize: appFontSizes.heading,
    lineHeight: appLineHeights.heading,
    fontWeight: appFontWeights.bold,
  },
  screenTitle: {
    fontSize: appFontSizes.screenTitle,
    lineHeight: appLineHeights.screenTitle,
    fontWeight: appFontWeights.bold,
  },
  pageTitle: {
    fontSize: appFontSizes.pageTitle,
    lineHeight: appLineHeights.pageTitle,
    fontWeight: appFontWeights.bold,
  },
  display: {
    fontSize: appFontSizes.display,
    lineHeight: appLineHeights.display,
    fontWeight: appFontWeights.bold,
  },
} as const satisfies Record<string, TextStyle>;
