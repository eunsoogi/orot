import {
  AppState,
  type LayoutChangeEvent,
  type ScrollViewProps,
} from 'react-native';
import type { useConversationReadingPosition } from './useConversationReadingPosition';
import type { useConversationJumpToLatest } from './useConversationJumpToLatest';
import type { useConversationTranscriptWindow } from './useConversationTranscriptWindow';
/** Ignore UIKit's snapshot/reflow geometry, not the live transcript or actual data changes. */
export function canApplyConversationScrollGeometry() {
  const phase = AppState.currentState;
  return phase !== 'inactive' && phase !== 'background';
}

/** Keep background snapshots from moving the last-message anchor. */
export function tailLayout(
  messageEnd: { current: number | null },
  refresh: () => void,
  follow?: () => unknown,
) {
  return ({ nativeEvent }: LayoutChangeEvent) => {
    if (!canApplyConversationScrollGeometry()) return;
    messageEnd.current = nativeEvent.layout.y;
    refresh();
    follow?.();
  };
}

/** Preserve event ordering: reader intent cancels restoration before paging or bottom-follow decisions. */
export function conversationHistoryScrollEvents({
  reading,
  viewportHeight,
  followLatest,
  cancelInitialPlacement,
  jumpControl,
  window,
  userScrolling,
  expectedOffset,
}: {
  viewportHeight: { current: number };
  followLatest: (contentHeight?: number) => unknown;
  cancelInitialPlacement: () => void;
  reading: ReturnType<typeof useConversationReadingPosition>;
  jumpControl: ReturnType<typeof useConversationJumpToLatest>;
  window: ReturnType<typeof useConversationTranscriptWindow>;
  userScrolling: { current: boolean };
  expectedOffset: { current: number | null };
}): Pick<
  ScrollViewProps,
  | 'onLayout'
  | 'onContentSizeChange'
  | 'onScrollBeginDrag'
  | 'onScrollEndDrag'
  | 'onMomentumScrollBegin'
  | 'onMomentumScrollEnd'
  | 'onScroll'
  | 'onScrollToTop'
> {
  const finishReadingGesture: NonNullable<
    ScrollViewProps['onScrollEndDrag']
  > = event => {
    // A source dismissal can queue a scroll event for older geometry.
    // Save the final native gesture sample while it still owns the reader position.
    if (
      userScrolling.current &&
      event?.nativeEvent &&
      canApplyConversationScrollGeometry()
    )
      jumpControl.onScroll(event, true);
    userScrolling.current = false;
    reading.save();
  };
  return {
    onLayout: ({ nativeEvent }) => {
      if (!canApplyConversationScrollGeometry()) return;
      viewportHeight.current = nativeEvent.layout.height;
      jumpControl.refresh({ height: nativeEvent.layout.height });
      followLatest();
    },
    onContentSizeChange: (_width, height) => {
      if (!canApplyConversationScrollGeometry()) return;
      jumpControl.refresh({
        height: viewportHeight.current,
        contentHeight: height,
      });
      followLatest(height);
    },
    onScrollBeginDrag: () => {
      cancelInitialPlacement();
      reading.cancel();
      jumpControl.cancelJump();
      window.cancelAnchor();
      userScrolling.current = true;
      expectedOffset.current = null;
    },
    onScrollEndDrag: finishReadingGesture,
    onMomentumScrollBegin: () => {
      userScrolling.current = true;
    },
    onMomentumScrollEnd: finishReadingGesture,
    onScroll: event => {
      if (!canApplyConversationScrollGeometry()) return;
      jumpControl.onScroll(event);
      window.onTopEdge(
        event.nativeEvent.contentOffset.y,
        userScrolling.current,
      );
    },
    onScrollToTop: () => {
      cancelInitialPlacement();
      reading.cancel();
      expectedOffset.current = null;
      userScrolling.current = false;
      // A status-bar tap settles a reader position just like the end of a drag.
      jumpControl.scrollToTop();
      reading.save({ offset: 0, bottom: false });
    },
  };
}
