import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';

/** Keeps the original-photo viewport within the saved detail's measured content column. */
export const medicalDocumentOriginalPhotoStyles = StyleSheet.create({
  panel: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: 20,
    marginVertical: 12,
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
    gap: 10,
    minHeight: 44,
    padding: 16,
  },
  statusText: {
    color: appColors.secondary,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 20,
  },
});
