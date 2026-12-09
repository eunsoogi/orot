import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Screen spacing stays inside the shell-provided content frame without another rail deduction. */
export const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    gap: appSpacing.lg,
    padding: appSpacing.xxl,
    backgroundColor: appColors.background,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: appSpacing.md,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
    flexShrink: 1,
  },
  message: { color: appColors.secondary, fontSize: appFontSizes.body },
  provenanceNote: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
  },
  error: { color: appColors.danger },
});
