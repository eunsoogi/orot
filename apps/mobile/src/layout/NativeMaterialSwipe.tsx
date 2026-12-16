import { useMemo, type ReactNode } from 'react';
import {
  PanResponder,
  requireNativeComponent,
  Platform,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { appRadii } from './appRadii';
import {
  swipeActionCaption,
  type SwipeActionIconTile,
} from './SwipeActionIconTiles';

export type NativeMaterialDeleteAppearance = 'full-size-delete';

interface NativeProps extends ViewProps {
  readonly materialActions: readonly (Pick<
    SwipeActionIconTile,
    'label' | 'symbol' | 'tone' | 'testID' | 'iconOnly'
  > & {
    readonly caption: string;
    readonly appearance?: NativeMaterialDeleteAppearance;
  })[];
  readonly materialDisabled: boolean;
  readonly materialFaceRadius: number;
  readonly materialRevealed: boolean;
  readonly onMaterialSwipeAction: (
    event: NativeSyntheticEvent<{ index: number; actionID: string }>,
  ) => void;
  readonly onMaterialSwipeReveal: (
    event: NativeSyntheticEvent<{ revealed: boolean }>,
  ) => void;
}

const NativeSurface =
  Platform.OS === 'ios'
    ? requireNativeComponent<NativeProps>('MaterialSwipeSurface')
    : null;

/** Keep capability and confirmation with the owning React route, never the native gesture. */
export function NativeMaterialSwipe({
  actions,
  children,
  disabled,
  revealed,
  onRevealedChange,
  testID,
  deleteAppearance,
}: {
  readonly actions: readonly SwipeActionIconTile[];
  readonly children: ReactNode;
  readonly disabled: boolean;
  readonly revealed: boolean;
  readonly onRevealedChange: (revealed: boolean) => void;
  readonly testID: string;
  readonly deleteAppearance?: NativeMaterialDeleteAppearance;
}) {
  const pressCancellation = useMemo(
    () =>
      PanResponder.create({
        // UIKit keeps the swipe and settlement. Taking only the JS responder
        // terminates a child Pressable before this horizontal drag can tap it.
        onMoveShouldSetPanResponderCapture: (
          _,
          { dx, dy, numberActiveTouches },
        ) =>
          !disabled &&
          numberActiveTouches === 1 &&
          Math.abs(dx) >= 12 &&
          Math.abs(dx) > Math.abs(dy) * 1.35,
        onPanResponderTerminationRequest: () => true,
        onShouldBlockNativeResponder: () => false,
      }),
    [disabled],
  );
  if (!NativeSurface) return <>{children}</>;
  return (
    <View {...pressCancellation.panHandlers}>
      <NativeSurface
        testID={testID}
        materialActions={actions.map(action => ({
          caption: swipeActionCaption(action),
          label: action.label,
          symbol: action.symbol,
          tone: action.tone,
          testID: action.testID,
          ...(action.iconOnly && { iconOnly: true }),
          ...(deleteAppearance && action.tone === 'destructive'
            ? { appearance: deleteAppearance }
            : {}),
        }))}
        materialDisabled={disabled}
        materialFaceRadius={appRadii.xl}
        materialRevealed={revealed}
        onMaterialSwipeReveal={event => {
          const next = event.nativeEvent.revealed;
          if (!disabled || !next) onRevealedChange(next);
        }}
        onMaterialSwipeAction={event => {
          const index = event.nativeEvent.index;
          const action = Number.isInteger(index) ? actions[index] : undefined;
          if (!disabled && action?.testID === event.nativeEvent.actionID)
            action.onPress();
        }}
      >
        {children}
      </NativeSurface>
    </View>
  );
}
