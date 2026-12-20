import { StyleSheet, View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { navigationMoreDescriptor } from './navigationActionDescriptor';
import type { NavigationContentFrame } from './navigationContentFrame';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometrySnapshot,
} from './navigationGeometry';

const target = 44;

type EscapeSlot = Readonly<{ left: number; bottom: number }>;

/** Reserve an actual safe touch rectangle beside an unfit rail, not a new
 * top or bottom navigation owner. The root overlay measures its clearance. */
export function navigationUnfitRailSlot(
  geometry: NavigationGeometrySnapshot,
  frame: NavigationContentFrame,
  side: 'left' | 'right',
  keyboardHeight: number,
): EscapeSlot | undefined {
  const window = geometry.windowBounds;
  const keyboard =
    geometry.dockedKeyboardFrame ??
    (keyboardHeight > 0
      ? {
          ...window,
          y: window.y + window.height - keyboardHeight,
          height: keyboardHeight,
        }
      : undefined);
  const clear = createNavigationGeometrySnapshot({
    ...geometry,
    viewportBounds: frame.availableContentFrame,
    reservedRegions: keyboard
      ? [
          ...geometry.reservedRegions,
          {
            id: 'rail-escape-keyboard',
            kind: 'occlusion',
            frame: keyboard,
            margins: { top: 0, right: 0, bottom: 0, left: 0 },
            isActive: true,
          },
        ]
      : geometry.reservedRegions,
  });
  const viewport = frame.viewportFrame;
  const fits = clear?.usableRegions
    .filter(region => region.width >= target && region.height >= target)
    .sort(
      (a, b) =>
        b.y + b.height - (a.y + a.height) ||
        (side === 'left' ? a.x - b.x : b.x + b.width - (a.x + a.width)),
    );
  const region = fits?.[0];
  if (!region) return undefined;

  return {
    left:
      (side === 'left' ? region.x : region.x + region.width - target) -
      viewport.x,
    bottom: viewport.y + viewport.height - (region.y + region.height),
  };
}

/** One neutral native More opens the existing protected navigation choices. */
export function NavigationUnfitRailEscape({
  slot,
  disabled,
  onPress,
}: {
  slot: EscapeSlot;
  disabled: boolean;
  onPress: () => void;
}) {
  const more = navigationMoreDescriptor(false);
  return (
    <View
      pointerEvents="box-none"
      style={{ marginLeft: slot.left, marginBottom: slot.bottom }}
      testID="navigation-unfit-rail-escape"
    >
      <GlassIconButton
        navigationAction={{ ...more, neutralSelection: true }}
        symbolName="ellipsis"
        accessibilityLabel={more.accessibilityLabel}
        disabled={disabled}
        onPress={onPress}
        style={styles.target}
        testID={more.testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({ target: { width: target, height: target } });
