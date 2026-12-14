import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

export const mealFoodSearchStyles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    borderRadius: appRadii.control,
    backgroundColor: appColors.surface,
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    color: appColors.text,
    ...appTypography.body,
  },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
  result: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: appColors.border,
    gap: appSpacing.xs,
    minHeight: 44,
    paddingVertical: appSpacing.sm,
  },
  pressed: { opacity: 0.72 },
  alternatives: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
    paddingTop: appSpacing.sm,
  },
});
