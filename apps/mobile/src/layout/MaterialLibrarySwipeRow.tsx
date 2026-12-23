import { useMemo, type ReactNode } from 'react';
import { Animated, Platform, StyleSheet } from 'react-native';
import { appColors } from './appColors';
import {
  SwipeActionIconTiles,
  swipeActionIconTileLaneWidth,
  type SwipeActionIconTile,
} from './SwipeActionIconTiles';
import { TrailingSwipeAction } from './TrailingSwipeAction';
import {
  NativeMaterialSwipe,
  type NativeMaterialDeleteAppearance,
} from './NativeMaterialSwipe';
import { appRadii } from './appRadii';

const hairline = StyleSheet.hairlineWidth;
const faceInset = 12;
const verticalInset = 14;
// Reserve the fixed 48 pt disc plus UIKit's separate caption and insets.
const fullSizeDeleteMinRowHeight = 48 + 32;

/** Each row owns its paint. The outline clips only the list's two outer corners. */
export const materialLibraryOutline = {
  borderRadius: appRadii.lg,
  minWidth: 0,
  overflow: 'hidden',
} as const;

/** UIKit owns the native offset. Keep the painted face and its divider in sync
 * with editing, or follow the continuous offset on the gesture fallback. */
export function MaterialLibraryFace({
  children,
  divider,
  flushFace = false,
  nativeEditing = false,
  offset,
  testID,
  reservesFullSizeDelete = false,
}: {
  readonly children: ReactNode;
  readonly divider: boolean;
  /** Omits the horizontal row inset when the child surface owns its own bounds (e.g. grid tiles). */
  readonly flushFace?: boolean;
  readonly nativeEditing?: boolean;
  readonly offset?: Animated.Value;
  readonly reservesFullSizeDelete?: boolean;
  readonly testID: string;
}) {
  const contour = useMemo(() => {
    if (nativeEditing) return { radius: appRadii.xl, rule: 0 };
    if (!offset) return undefined;
    // Exact zero alone is grouped. A fractional reversal follows the same curve.
    const range = { inputRange: [-1, 0], extrapolate: 'clamp' as const };
    return {
      radius: offset.interpolate({ ...range, outputRange: [appRadii.xl, 0] }),
      rule: offset.interpolate({ ...range, outputRange: [0, 1] }),
    };
  }, [nativeEditing, offset]);
  return (
    <Animated.View
      style={[
        styles.face,
        flushFace && styles.flushFace,
        reservesFullSizeDelete && styles.fullSizeDeleteFace,
        divider && styles.reserveDivider,
        contour && { borderRadius: contour.radius },
      ]}
      testID={testID}
    >
      {children}
      {divider ? (
        // Keep the hairline's space in both states so adjacent rows don't jump.
        <Animated.View
          pointerEvents="none"
          style={[styles.divider, contour && { opacity: contour.rule }]}
          testID={`${testID}-divider`}
        />
      ) : null}
    </Animated.View>
  );
}

type RowActions =
  | readonly [SwipeActionIconTile]
  | readonly [SwipeActionIconTile, SwipeActionIconTile];

/** Shares motion and icon tiles, not capability, destructive confirmation or routing. */
export function MaterialLibrarySwipeRow({
  actions,
  children,
  disabled,
  divider,
  flushFace = false,
  revealed,
  onRevealedChange,
  testID,
  faceTestID,
  tileTestID = `${testID}-tiles`,
  accessibleFallback = false,
  nativeDeleteAppearance,
}: {
  readonly actions: RowActions;
  readonly children: ReactNode;
  readonly disabled: boolean;
  readonly divider: boolean;
  readonly flushFace?: boolean;
  readonly revealed: boolean;
  readonly onRevealedChange: (open: boolean) => void;
  readonly testID: string;
  readonly faceTestID: string;
  readonly tileTestID?: string;
  readonly accessibleFallback?: boolean;
  readonly nativeDeleteAppearance?: NativeMaterialDeleteAppearance;
}) {
  // All material rows use UIKit on iOS. Only an explicit accessibility reveal
  // needs the programmatic fallback when UIKit cannot open the native lane.
  if (Platform.OS === 'ios' && !accessibleFallback) {
    return (
      <NativeMaterialSwipe
        actions={actions}
        disabled={disabled}
        revealed={revealed}
        onRevealedChange={onRevealedChange}
        testID={testID}
        deleteAppearance={nativeDeleteAppearance}
      >
        <MaterialLibraryFace
          divider={divider}
          flushFace={flushFace}
          nativeEditing={revealed && !disabled}
          testID={faceTestID}
          reservesFullSizeDelete={nativeDeleteAppearance === 'full-size-delete'}
        >
          {children}
        </MaterialLibraryFace>
      </NativeMaterialSwipe>
    );
  }
  return (
    <TrailingSwipeAction
      revealDuringDrag
      disabled={disabled}
      revealed={revealed}
      onRevealedChange={onRevealedChange}
      testID={testID}
      revealWidth={swipeActionIconTileLaneWidth(actions.length)}
      renderAction={enabled => (
        <SwipeActionIconTiles
          actions={actions}
          disabled={!enabled}
          testID={tileTestID}
        />
      )}
    >
      {offset => (
        <MaterialLibraryFace
          divider={divider}
          flushFace={flushFace}
          offset={offset}
          testID={faceTestID}
        >
          {children}
        </MaterialLibraryFace>
      )}
    </TrailingSwipeAction>
  );
}

const styles = StyleSheet.create({
  face: {
    backgroundColor: appColors.surface,
    paddingHorizontal: faceInset,
  },
  flushFace: { paddingHorizontal: 0 },
  fullSizeDeleteFace: {
    minHeight: fullSizeDeleteMinRowHeight,
    justifyContent: 'center',
  },
  reserveDivider: { paddingBottom: hairline },
  divider: {
    position: 'absolute',
    left: faceInset,
    right: faceInset,
    bottom: 0,
    height: hairline,
    backgroundColor: appColors.border,
  },
});

export const materialLibraryFacePadding = verticalInset;
