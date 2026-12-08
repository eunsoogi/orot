import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

export const a2uiSurfaceStyles = StyleSheet.create({
  surface: { minWidth: 0 },
  stack: { gap: appSpacing.sm, minWidth: 0 },
  card: {
    padding: appSpacing.md,
    borderRadius: appRadii.md,
    gap: appSpacing.sm,
    minWidth: 0,
    backgroundColor: appColors.primarySoft,
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: appSpacing.md,
    minWidth: 0,
  },
  column: { flex: 1, minWidth: 0 },
  naturalColumn: { flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  divider: {
    backgroundColor: appColors.border,
    alignSelf: 'stretch',
    height: StyleSheet.hairlineWidth,
  },
  verticalDivider: {
    backgroundColor: appColors.border,
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
  },
  tabList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.tight,
    minWidth: 0,
  },
  tab: {
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: appSpacing.md,
    borderRadius: appRadii.sm,
  },
  selectedTab: { backgroundColor: appColors.primarySoft },
  body: { fontSize: appFontSizes.callout, flexShrink: 1 },
  caption: {
    fontSize: appFontSizes.footnote,
    color: appColors.secondary,
    flexShrink: 1,
  },
});
