import { createContext } from 'react';
import type { PanResponderGestureState } from 'react-native';

type SwipeInputPhase = 'grant' | 'move' | 'release' | 'terminate';

type SwipeContactEvent = {
  readonly nativeEvent: {
    readonly changedTouches: readonly { readonly identifier: number }[];
    readonly touches: readonly unknown[];
  };
};

/** The synthetic test host may observe real responder events without altering settlement. */
export const MaterialSwipeInputObservation = createContext<
  | ((
      row: string,
      phase: SwipeInputPhase,
      event: SwipeContactEvent,
      gesture: Pick<PanResponderGestureState, 'dx' | 'dy'>,
      wasOpen: boolean,
    ) => void)
  | undefined
>(undefined);
