import { StyleSheet } from 'react-native';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';
import { appColors } from '../layout/appColors';

export const dietEditorSheetStyles = StyleSheet.create({
  screen: { flex: 1, minWidth: 0 },
  side: { position: 'absolute', top: 0, bottom: 0, zIndex: 1 },
  left: { left: 0 },
  right: { right: 0 },
  surface: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  lane: {
    alignSelf: 'center',
    flex: 1,
    width: '100%',
  },
});

type SideInsets = { left: number; right: number };

/** Room for the side rail beyond what the safe area already keeps free. */
export const dietEditorRailPadding = (
  rail: DietFoodSearchRail | undefined,
  insets: SideInsets,
) =>
  rail &&
  (rail.side === 'left'
    ? { paddingLeft: Math.max(0, rail.laneWidth - insets.left) }
    : { paddingRight: Math.max(0, rail.laneWidth - insets.right) });

export function dietEditorScrollInsets(
  width: number,
  insets: SideInsets,
  maxWidth: number,
  rail?: DietFoodSearchRail,
) {
  const leftInset = Math.max(
    insets.left,
    rail?.side === 'left' ? rail.laneWidth : 0,
  );
  const rightInset = Math.max(
    insets.right,
    rail?.side === 'right' ? rail.laneWidth : 0,
  );
  const remaining = width - leftInset - rightInset;
  const centeredGutter = Math.max(0, (remaining - maxWidth) / 2);
  return {
    left: remaining > 0 ? leftInset + centeredGutter : 0,
    right: remaining > 0 ? rightInset + centeredGutter : 0,
    mirrorIndicator: remaining > 0 && rail?.side === 'left',
  };
}
