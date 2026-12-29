import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes, appTypography } from '../../layout/appTypography';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';

export const disclosureStyles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  column: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    ...pageHeadingStyles.inset,
    gap: appSpacing.lg,
  },
  card: {
    paddingHorizontal: appSpacing.lg,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
  },
  recipients: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    paddingVertical: appSpacing.lg,
  },
  recipientsStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  recipientNames: { ...appTypography.bodyCompact, fontWeight: '500' },
  recipientNamesInline: { flex: 1, textAlign: 'right' },
  label: { ...appTypography.footnote, color: appColors.secondary },
  all: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    paddingVertical: appSpacing.lg,
  },
  allTitle: { ...appTypography.bodyStrong, flex: 1 },
  item: { flexDirection: 'row', alignItems: 'center', gap: appSpacing.sm },
  itemStacked: { flexDirection: 'column', alignItems: 'stretch' },
  itemDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
  },
  itemChoice: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.sm,
    paddingVertical: appSpacing.md,
  },
  itemChoiceInline: { flex: 1 },
  itemTitle: { ...appTypography.callout, flex: 1 },
  itemDetail: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: appSpacing.xs,
  },
  itemDetailText: { ...appTypography.footnote, color: appColors.secondary },
  caption: {
    ...appTypography.footnote,
    color: appColors.secondary,
    paddingHorizontal: appSpacing.lg,
  },
  error: {
    ...appTypography.subhead,
    color: appColors.danger,
    paddingHorizontal: appSpacing.lg,
  },
  actions: { gap: appSpacing.md, paddingTop: appSpacing.xs },
  fullText: { gap: appSpacing.lg },
  fullTextTitle: appTypography.title2,
  section: { gap: appSpacing.md, paddingVertical: appSpacing.lg },
  sectionTitle: appTypography.subheadStrong,
  group: { gap: appSpacing.xs },
  value: appTypography.calloutStrong,
  text: {
    ...appTypography.subhead,
    color: appColors.secondary,
  },
  message: {
    gap: appSpacing.tight,
    padding: appSpacing.md,
    backgroundColor: appColors.surface,
    marginVertical: appSpacing.xs,
    borderRadius: appRadii.md,
  },
  code: { fontFamily: 'monospace', fontSize: appFontSizes.caption },
});
