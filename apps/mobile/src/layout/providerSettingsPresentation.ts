import { StyleSheet } from 'react-native';
import { appColors } from './appColors';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from './iconSizing';
import { appSpacing } from './appSpacing';
import { appFontSizes } from './appTypography';
import { appRadii } from './appRadii';

export const providerCatalogContentInset = 16;
export const modelSettingsPageGap = 12;
const modelSettingsGroupSpacing = 22;
const catalogActionTargetSize = 44;

/** Filled grouping replaces decorative borders; option symbols still convey selection without color. */
export const providerSettingsStyles = StyleSheet.create({
  section: { gap: appSpacing.md, marginTop: modelSettingsGroupSpacing },
  // Conversation has a fixed summary outside the choices; Calendar and Voice
  // put it inside their panels. Both arrangements use one group spacing.
  firstSectionAfterSiblingSummary: {
    marginTop: modelSettingsGroupSpacing - modelSettingsPageGap,
  },
  heading: {
    fontSize: appFontSizes.title3,
    fontWeight: '600',
    color: appColors.text,
    paddingHorizontal: appSpacing.xs,
  },
  // Align horizontal and top insets with API account panels; keep bottom padding
  // compact because ExternalLink's 44pt target already provides trailing vertical space.
  account: {
    gap: appSpacing.sm,
    paddingHorizontal: appSpacing.lg,
    paddingTop: appSpacing.lg,
    paddingBottom: appSpacing.xs,
    borderRadius: appRadii.xl,
    borderWidth: 0,
    backgroundColor: appColors.surface,
  },
  // Catalog children own their 16pt inset; do not double-pad nested models.
  catalogAccount: {
    gap: appSpacing.sm,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.surface,
  },
  catalogContent: { gap: appSpacing.sm, padding: providerCatalogContentInset },
  // Match the model selection symbol's center without shrinking the touch target.
  // Keep the lane in the header so opening account details cannot move it.
  catalogActionLane: {
    width: catalogActionTargetSize,
    marginRight: (COMPACT_APP_SYMBOL_POINT_SIZE - catalogActionTargetSize) / 2,
    justifyContent: 'center',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.md },
  icon: {
    width: 48,
    height: 48,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: appFontSizes.title3,
    fontWeight: '600',
    color: appColors.text,
  },
  secondary: { fontSize: appFontSizes.footnote, color: appColors.secondary },
  copy: { flex: 1, minWidth: 0, gap: appSpacing.tight },
  action: {
    width: catalogActionTargetSize,
    height: catalogActionTargetSize,
    alignItems: 'center',
    justifyContent: 'center',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.cozy,
    minHeight: 82,
    padding: providerCatalogContentInset,
    borderWidth: 0,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.surface,
  },
  detail: { color: appColors.secondary, fontSize: appFontSizes.subhead },
});
