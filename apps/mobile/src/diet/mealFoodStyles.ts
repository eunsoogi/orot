import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

export const mealFoodStyles = StyleSheet.create({
  screen: { backgroundColor: appColors.background },
  searchScreen: { flex: 1 },
  editorNavigation: {
    alignItems: 'flex-start',
    paddingHorizontal: appSpacing.md,
  },
  searchActions: { alignItems: 'flex-end', paddingHorizontal: appSpacing.xl },
  hidden: { display: 'none' },
  sheet: {
    padding: appSpacing.xl,
    paddingBottom: appSpacing.xxxl,
    gap: appSpacing.lg,
  },
  input: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.control,
    color: appColors.text,
    minHeight: 44,
    padding: appSpacing.md,
    ...appTypography.body,
  },
  menuActions: { alignItems: 'flex-start' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  result: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.control,
    minHeight: 44,
    gap: appSpacing.xs,
    padding: appSpacing.md,
  },
  secondary: { color: appColors.secondary, ...appTypography.footnote },
  error: { color: appColors.danger, ...appTypography.body },
});
