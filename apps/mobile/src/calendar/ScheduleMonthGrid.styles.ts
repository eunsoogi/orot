import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export const styles = StyleSheet.create({
  cell: {
    // eslint-disable-next-line orot-design/no-raw-spacing -- 1pt keeps text width in the seven-column grid at 320pt.
    paddingHorizontal: 1,
    minWidth: 0,
    gap: appSpacing.micro,
    borderBottomColor: appColors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  monthCell: { width: '14.2857142857%' },
  accessibleCell: {
    width: '100%',
    paddingHorizontal: appSpacing.sm,
    paddingBottom: appSpacing.compact,
  },
  ordinary: { backgroundColor: appColors.primarySoft },
  saved: { backgroundColor: appColors.greenSoft },
  selected: { backgroundColor: appColors.primaryAction },
  title: {
    color: appColors.primaryText,
    fontSize: appFontSizes.micro,
    fontWeight: '600',
  },
  time: { color: appColors.secondary, fontSize: appFontSizes.micro },
  selectedText: { color: appColors.onPrimary },
  more: { alignItems: 'center', justifyContent: 'center' },
});
