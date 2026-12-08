import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Keeps the original-photo viewport within the saved detail's measured content column. */
export const medicalDocumentOriginalPhotoStyles = StyleSheet.create({
  panel: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: appSpacing.xl,
    marginVertical: appSpacing.md,
    minWidth: 0,
    overflow: 'hidden',
  },
  viewport: {
    backgroundColor: appColors.background,
    // Preserve the original card footprint now that the photo replaces its chrome.
    height: 440,
    overflow: 'hidden',
    width: '100%',
  },
  image: { height: '100%', width: '100%' },
  status: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.compact,
    minHeight: 44,
    padding: appSpacing.lg,
  },
  statusText: {
    color: appColors.secondary,
    flexShrink: 1,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
});
