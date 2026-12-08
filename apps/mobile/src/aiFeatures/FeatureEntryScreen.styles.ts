import { StyleSheet } from 'react-native';
import { hubSpacing } from '../layout/hubSpacing';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Defines restrained cards, semantic body colors, and the scalable conversation layout. */
export const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    gap: hubSpacing.item,
    paddingHorizontal: hubSpacing.horizontal,
    paddingTop: hubSpacing.top,
    paddingBottom: hubSpacing.bottom,
    backgroundColor: appColors.background,
  },
  embedded: { alignSelf: 'stretch', gap: hubSpacing.item },
  panel: { minWidth: 0, gap: hubSpacing.item },
  headingGroup: { gap: appSpacing.sm },
  heading: {
    color: appColors.text,
    fontSize: appFontSizes.screenTitle,
    fontWeight: '700',
    lineHeight: appLineHeights.screenTitle,
  },
  subtitle: {
    color: appColors.secondary,
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
  },
  section: { gap: appSpacing.md },
  separatedSection: {
    borderTopColor: appColors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: hubSpacing.item,
  },
  sectionHeading: {
    color: appColors.secondary,
    fontSize: appFontSizes.title3,
    fontWeight: '600',
  },
  list: { gap: hubSpacing.item },
  row: {
    alignItems: 'center',
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderWidth: 0,
    borderRadius: appRadii.md,
    flexDirection: 'row',
    gap: appSpacing.md,
    minHeight: 80,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.cozy,
  },
  conversationRow: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: appSpacing.sm,
    minHeight: 104,
  },
  conversationContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    minWidth: 0,
  },
  copy: { flex: 1, gap: appSpacing.xs, minWidth: 0 },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.body,
    fontWeight: '600',
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  conversationAction: {
    alignSelf: 'flex-end',
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
  },
  conversationActionText: {
    color: appColors.primaryText,
    flexShrink: 1,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.compact,
    marginTop: appSpacing.xs,
  },
  unavailable: { color: appColors.danger, padding: appSpacing.cozy },
  disclaimer: {
    flex: 1,
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
});
