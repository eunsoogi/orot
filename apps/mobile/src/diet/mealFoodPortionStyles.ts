import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

export const portionStyles = StyleSheet.create({
  surface: { flex: 1, minHeight: 0 },
  scroll: { flex: 1 },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    padding: appSpacing.lg,
    gap: appSpacing.lg,
  },
  group: { gap: appSpacing.sm },
  amountCard: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    padding: appSpacing.md,
    gap: appSpacing.sm,
  },
  amountLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  amountInput: { minWidth: 76, maxWidth: '100%' },
  units: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
  shareGroup: { gap: appSpacing.sm, marginTop: appSpacing.xs },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
});
