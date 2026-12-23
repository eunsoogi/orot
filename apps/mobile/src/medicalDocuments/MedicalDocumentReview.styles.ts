import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { hubSpacing } from '../layout/hubSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const styles = StyleSheet.create({
  // The shared page flow supplies the section seam, so panel padding caps the full document once.
  detailsPanel: {
    flexGrow: 1,
    minWidth: 0,
    backgroundColor: appColors.background,
    gap: appSpacing.cozy,
    paddingHorizontal: hubSpacing.horizontal,
    paddingTop: appSpacing.xxl,
    paddingBottom: 0,
  },
  // The same top gutter now belongs to the registered title, not the body.
  hostedHeadingBody: { paddingTop: 0 },
  previewPanel: {
    flexGrow: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: appColors.background,
    gap: appSpacing.cozy,
    paddingHorizontal: hubSpacing.horizontal,
    paddingTop: 0,
    paddingBottom: appSpacing.xxl,
  },
  filename: {
    color: appColors.primaryText,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  status: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  preview: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: 0,
  },
  previewContent: { gap: appSpacing.lg, padding: appSpacing.lg },
  originalPhoto: { width: '100%', height: 320 },
  section: { gap: appSpacing.sm },
  page: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
  text: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
  saveButton: {
    alignItems: 'center',
    backgroundColor: appColors.primaryAction,
    borderRadius: appRadii.lg,
    justifyContent: 'center',
    minHeight: 52,
  },
  saveText: {
    color: appColors.onPrimary,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
  },
  cancelButton: {
    alignItems: 'center',
    borderColor: appColors.border,
    borderRadius: appRadii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 48,
  },
  cancelText: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  disabled: { opacity: 0.55 },
});
