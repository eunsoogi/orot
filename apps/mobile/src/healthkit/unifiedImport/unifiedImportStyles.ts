import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';
import { appRadii } from '../../layout/appRadii';

/** Provider cards and outcomes share the adaptive palette of the other import routes. */
export const unifiedImportStyles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: appColors.background },
  container: { flexGrow: 1, padding: appSpacing.xxl, gap: appSpacing.xl },
  panel: { flex: 1, minWidth: 0, gap: appSpacing.md },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.headline,
    lineHeight: appLineHeights.title2,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    padding: appSpacing.lg,
    gap: appSpacing.md,
  },
  provider: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
  },
  providerIcon: {
    width: 44,
    height: 44,
    borderRadius: appRadii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.primarySoft,
  },
  providerText: { flex: 1, gap: appSpacing.xs },
  sectionTitle: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '600',
  },
  caption: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  option: {
    minHeight: 44,
    paddingHorizontal: appSpacing.compact,
    paddingVertical: appSpacing.compact,
    borderRadius: appRadii.md,
    borderWidth: 1,
    borderColor: appColors.border,
    gap: appSpacing.xs,
  },
  selectedOption: {
    borderColor: appColors.primaryAction,
    backgroundColor: appColors.primarySoft,
  },
  outcome: {
    paddingVertical: appSpacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: appColors.border,
    gap: appSpacing.xs,
  },
  optionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.tight,
  },
  optionLabel: { color: appColors.text, fontSize: appFontSizes.subhead },
  status: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.sm,
  },
  noticeText: {
    flex: 1,
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  section: { gap: appSpacing.md },
  // Pair the panel's 12-point gap with 8 points to keep the 20-point header rhythm.
  headerSection: { gap: appSpacing.md, marginBottom: appSpacing.sm },
  candidate: {
    padding: appSpacing.lg,
    gap: appSpacing.sm,
    borderRadius: appRadii.control,
    borderWidth: 1,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
  },
  selectedCandidate: { borderColor: appColors.primaryAction },
  error: {
    color: appColors.danger,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
