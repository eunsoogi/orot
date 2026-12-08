import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Layout of the stored-records recovery screen. */
export const storedDataRecoveryStyles = StyleSheet.create({
  surface: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: appSpacing.xxl,
    paddingVertical: appSpacing.xxxl,
  },
  group: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    gap: appSpacing.lg,
  },
  section: { gap: appSpacing.sm },
  title: { fontSize: appFontSizes.title2, fontWeight: '600' },
  heading: { fontSize: appFontSizes.callout, fontWeight: '600' },
  body: {
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
    color: appColors.secondary,
  },
  warningBox: {
    padding: appSpacing.md,
    borderRadius: appRadii.md,
    backgroundColor: appColors.warningSurface,
  },
  warning: {
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
    fontWeight: '600',
    color: appColors.warning,
  },
  code: {
    textAlign: 'center',
    fontSize: appFontSizes.footnote,
    color: appColors.secondary,
  },
});
