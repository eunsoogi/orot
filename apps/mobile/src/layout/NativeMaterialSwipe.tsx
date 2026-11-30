import type { ReactNode } from 'react';
import {
  requireNativeComponent,
  Platform,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import type { SwipeActionIconTile } from './SwipeActionIconTiles';

interface NativeProps extends ViewProps {
  readonly materialActions: readonly Pick<
    SwipeActionIconTile,
    'caption' | 'label' | 'symbol' | 'tone' | 'testID'
  >[];
  readonly materialDisabled: boolean;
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
}: {
  readonly actions: readonly SwipeActionIconTile[];
  readonly children: ReactNode;
  readonly disabled: boolean;
  readonly revealed: boolean;
  readonly onRevealedChange: (revealed: boolean) => void;
  readonly testID: string;
}) {
  if (!NativeSurface) return <>{children}</>;
  return (
    <NativeSurface
      testID={testID}
      // UIKit exposes one title for display and VoiceOver, so retain the full action label.
      materialActions={actions.map(
        ({ caption, label, symbol, tone, testID: actionID }) => ({
          caption,
          label,
          symbol,
          tone,
          testID: actionID,
        }),
      )}
      materialDisabled={disabled}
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
  );
}
