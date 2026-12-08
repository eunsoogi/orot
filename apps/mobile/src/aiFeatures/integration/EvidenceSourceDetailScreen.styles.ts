import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: appColors.background },
  container: {
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.lg,
  },
  sheetContainer: { gap: appSpacing.md, paddingBottom: appSpacing.xl },
  subtitle: {
    fontSize: appFontSizes.subhead,
    color: appColors.secondary,
    marginBottom: appSpacing.md,
  },
  error: { color: appColors.danger },
});
