import { StyleSheet } from 'react-native';
import { hubSpacing } from '../layout/hubSpacing';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

/** Bounded local-memory presentation shared by all loading and recovery states. */
export const savedMemoryStyles = StyleSheet.create({
  section: { gap: appSpacing.md, minWidth: 0 },
  // Standalone detail has no Records panel ancestor to provide reading margins.
  detail: { paddingHorizontal: hubSpacing.horizontal },
  readingDetail: {
    width: '100%',
    maxWidth: 736,
    alignSelf: 'center',
    gap: appSpacing.xl,
    paddingTop: hubSpacing.top,
    paddingBottom: hubSpacing.bottom,
  },
  entry: {
    borderRadius: appRadii.card,
    backgroundColor: appColors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
  },
  // Wrapping keeps shared 44pt controls and large text inside narrow layouts.
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: appSpacing.md,
  },
  title: {
    fontSize: appFontSizes.title3,
    fontWeight: '700',
    color: appColors.text,
  },
  description: {
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    color: appColors.secondary,
  },
  row: {
    gap: appSpacing.sm,
    paddingTop: appSpacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
  },
  kind: {
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
    color: appColors.secondary,
  },
  body: {
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.body,
    color: appColors.text,
  },
});
