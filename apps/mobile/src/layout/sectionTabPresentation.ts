import { StyleSheet } from 'react-native';
import { appColors } from './appColors';
import { appSpacing } from './appSpacing';
import { appRadii } from './appRadii';
import { appFontSizes } from './appTypography';

/** Filled selected segments preserve contrast and geometry without an extra container outline. */
export const sectionTabStyles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    padding: appSpacing.xs,
    borderRadius: appRadii.xxl,
    borderWidth: 0,
    backgroundColor: appColors.background,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.compact,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: appRadii.xl,
  },
  selectedTab: { backgroundColor: appColors.text, borderRadius: appRadii.full },
  label: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    fontWeight: '600',
    textAlign: 'center',
  },
  // eslint-disable-next-line orot-design/no-low-contrast-text-color -- High-contrast inverted pill over appColors.text (15.02:1 light / 19.05:1 dark).
  selectedLabel: { color: appColors.background },
  glassSelectedLabel: { color: appColors.text },
});
