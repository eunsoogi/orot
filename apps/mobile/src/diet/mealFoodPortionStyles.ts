import { I18nManager, StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

export const portionStyles = StyleSheet.create({
  surface: { flex: 1, minHeight: 0, backgroundColor: appColors.background },
  // All cards are consecutive scroll content, including the only Save action.
  scroll: { flex: 1 },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    padding: appSpacing.lg,
    gap: appSpacing.md,
  },
  group: { gap: appSpacing.sm },
  card: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    padding: appSpacing.md,
    gap: appSpacing.sm,
  },
  amountLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  amountValue: {
    ...appTypography.pageTitle,
    textAlign: I18nManager.isRTL ? 'right' : 'left',
  },
  amountInput: { flex: 1, minWidth: 0 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
  choice: { flexGrow: 1, flexBasis: 44 },
  measuredChoice: { flexBasis: 60 },
  largeChoice: { flexBasis: '43%' },
});
