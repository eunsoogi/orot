import { StyleSheet } from 'react-native';
import type { DietFoodSearchRail } from './useDietFoodSearchRail';
import { appColors } from '../layout/appColors';

export const dietEditorSheetStyles = StyleSheet.create({
  screen: { flex: 1, minWidth: 0 },
  screenHeading: { alignSelf: 'stretch' },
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

export function dietEditorScrollInsets(
  width: number,
  insets: { left: number; right: number },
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
