import { StyleSheet } from 'react-native';
import { appColors } from './appColors';

/** Filled selected segments preserve contrast and geometry without an extra container outline. */
export const sectionTabStyles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 24,
    borderWidth: 0,
    backgroundColor: appColors.background,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
  },
  selectedTab: { backgroundColor: appColors.text },
  label: {
    color: appColors.secondary,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  // eslint-disable-next-line orot-design/no-low-contrast-text-color -- High-contrast inverted pill over appColors.text (15.02:1 light / 19.05:1 dark).
  selectedLabel: { color: appColors.background },
  glassSelectedLabel: { color: appColors.text },
});
