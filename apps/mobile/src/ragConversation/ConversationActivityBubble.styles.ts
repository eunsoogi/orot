import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

/** Filled grouping separates decorative activity dots without implying an outlined control. */
export const styles = StyleSheet.create({
  bubble: {
    alignSelf: 'flex-start',
    minWidth: 56,
    height: 36,
    paddingHorizontal: appSpacing.cozy,
    borderWidth: 0,
    borderRadius: appRadii.card,
    backgroundColor: appColors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: appSpacing.tight,
  },
  // Voice shares these dots, but places the capsule on its centered status axis.
  centered: { alignSelf: 'center' },
  dot: {
    width: 6,
    height: 6,
    borderRadius: appRadii.full,
    backgroundColor: appColors.secondary,
  },
});
