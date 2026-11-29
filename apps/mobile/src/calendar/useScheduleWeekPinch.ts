import { useLayoutEffect, useRef, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';
import {
  schedulePinchAnchor,
  schedulePinchOffset,
  scheduleWeekHeight,
} from './scheduleWeekLayout';

type Touch = GestureResponderEvent['nativeEvent']['touches'][number];

function pair(touches: readonly Touch[]) {
  if (touches.length !== 2) return null;
  const [a, b] = touches;
  if (!Number.isFinite(a.pageY) || !Number.isFinite(b.pageY)) return null;
  return {
    id: [a.identifier, b.identifier].sort().join(':'),
    span: Math.abs(a.pageY - b.pageY),
    midpoint: (a.pageY + b.pageY) / 2,
  };
}

/** Keep the touched fractional week still while the surrounding calendar resizes. */
export function useScheduleWeekPinch({
  fontScale,
  caption,
  scroll,
  currentOffset,
  viewportTop,
}: {
  fontScale: number;
  caption: number;
  scroll: (offset: number) => void;
  currentOffset: () => number;
  viewportTop: () => number;
}) {
  const [layout, setLayout] = useState({
    density: 0,
    offset: null as number | null,
  });
  const [pinching, setPinching] = useState(false);
  const height = scheduleWeekHeight(layout.density, fontScale);
  const session = useRef<{
    pair: NonNullable<ReturnType<typeof pair>>;
    density: number;
    anchor: ReturnType<typeof schedulePinchAnchor>;
    viewport: number;
  } | null>(null);
  const local = useRef(new Set<number>());
  const admittedPair = (touches: readonly Touch[]) =>
    touches.every(touch => local.current.has(touch.identifier))
      ? pair(touches)
      : null;
  const begin = (candidate: NonNullable<ReturnType<typeof pair>>) => {
    const viewport = viewportTop();
    session.current = {
      pair: candidate,
      density: layout.density,
      anchor: schedulePinchAnchor(
        currentOffset() + candidate.midpoint - viewport,
        height,
        caption,
      ),
      viewport,
    };
    setPinching(true);
  };
  const end = () => {
    session.current = null;
    local.current.clear();
    setPinching(false);
  };
  const track = ({ nativeEvent }: GestureResponderEvent) => {
    const next = admittedPair(nativeEvent.touches);
    if (!next || !session.current) return;
    const initial = session.current;
    if (initial.pair.id !== next.id) {
      begin(next);
      return;
    }
    const density = Math.max(
      0,
      Math.min(6, initial.density + (next.span - initial.pair.span) / 16),
    );
    const offset = schedulePinchOffset(
      initial.anchor,
      scheduleWeekHeight(density, fontScale),
      caption,
      next.midpoint - initial.viewport,
    );
    setLayout({ density, offset });
  };
  // The offset and row dimensions publish in the same React layout commit.
  useLayoutEffect(() => {
    if (layout.offset !== null) scroll(layout.offset);
  }, [layout, scroll]);
  return {
    density: layout.density,
    height,
    pinching,
    responders: {
      onStartShouldSetResponderCapture: ({
        nativeEvent,
      }: GestureResponderEvent) => {
        if (nativeEvent.touches.length === 1) local.current.clear();
        for (const touch of nativeEvent.changedTouches)
          local.current.add(touch.identifier);
        return admittedPair(nativeEvent.touches) !== null;
      },
      onMoveShouldSetResponderCapture: ({
        nativeEvent,
      }: GestureResponderEvent) => admittedPair(nativeEvent.touches) !== null,
      onResponderGrant: ({ nativeEvent }: GestureResponderEvent) => {
        const candidate = admittedPair(nativeEvent.touches);
        if (candidate) begin(candidate);
      },
      onResponderMove: track,
      onTouchEndCapture: ({ nativeEvent }: GestureResponderEvent) => {
        for (const touch of nativeEvent.changedTouches)
          local.current.delete(touch.identifier);
      },
      onResponderRelease: end,
      onResponderTerminate: end,
      onResponderTerminationRequest: () => !session.current,
    },
  };
}
