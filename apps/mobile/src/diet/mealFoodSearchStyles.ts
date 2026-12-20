import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';

export const mealFoodSearchStyles = StyleSheet.create({
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
  result: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: appColors.border,
    gap: appSpacing.xs,
    minHeight: 44,
    paddingVertical: appSpacing.sm,
  },
  resultValues: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: appSpacing.lg,
    rowGap: appSpacing.xs,
  },
  pressed: { opacity: 0.72 },
  alternatives: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.sm,
  },
});
