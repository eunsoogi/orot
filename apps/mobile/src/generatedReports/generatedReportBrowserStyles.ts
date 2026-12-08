import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { materialLibraryStyles } from '../layout/MaterialLibraryRows';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

const detail = StyleSheet.create({
  panel: {
    gap: appSpacing.md,
    padding: appSpacing.lg,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
  },
  heading: { fontSize: appFontSizes.title2, fontWeight: '600' },
  // Match the original action's minimum height when it becomes the end notice.
  pagination: { minHeight: 48, justifyContent: 'center', gap: appSpacing.sm },
});

export const generatedReportBrowserStyles = {
  ...detail,
  libraryDescription: materialLibraryStyles.description,
};
