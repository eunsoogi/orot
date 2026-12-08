import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const recordingExportPanelStyles = StyleSheet.create({
  panel: { gap: appSpacing.cozy },
  subtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.body,
    marginBottom: appSpacing.compact,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
  },
  privacyNote: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.compact,
    paddingVertical: appSpacing.tight,
  },
  privacyCopy: {
    color: appColors.secondary,
    flex: 1,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
