import { createScheduleAnchorCommitHandoff } from './scheduleAnchorCommit';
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
  publish,
  nativeAnchor = false,
  currentOffset,
  viewportTop,
}: {
  fontScale: number;
  caption: number;
  scroll: (offset: number, rowHeight: number) => void;
  publish: (offset: number, rowHeight: number) => void;
  nativeAnchor?: boolean;
  currentOffset: () => number;
  viewportTop: () => number;
}) {
  const [layout, setLayout] = useState({
    density: 0,
    commit: null as
      import('./scheduleAnchorCommit').ScheduleAnchorCommit | null,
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
  const pending = useRef<{
    session: NonNullable<typeof session.current>;
    sample: NonNullable<ReturnType<typeof pair>>;
  } | null>(null);
  const frame = useRef<number | null>(null);
  const applied = useRef(layout);
  const committed = useRef(layout);
  const generation = useRef(0);
  const nativeFailed = useRef(false);
  const ports = useRef({ scroll, publish });
  ports.current = { scroll, publish };
  const [handoff] = useState(() =>
    createScheduleAnchorCommitHandoff(
      (offset, rowHeight) => {
        // If one owner loses the physical row, recover its last layout once;
        // freezing the failed pinch is safer than issuing scroll-end per frame.
        nativeFailed.current = true;
        ports.current.scroll(offset, rowHeight);
      },
      (offset, rowHeight) => ports.current.publish(offset, rowHeight),
    ),
  );
  const clearFrame = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  useLayoutEffect(
    () => () => {
      clearFrame();
      handoff.clear();
      pending.current = null;
      session.current = null;
    },
    [handoff],
  );
  const admittedPair = (touches: readonly Touch[]) =>
    touches.every(touch => local.current.has(touch.identifier))
      ? pair(touches)
      : null;
  const begin = (candidate: NonNullable<ReturnType<typeof pair>>) => {
    if (nativeFailed.current && session.current) return;
    nativeFailed.current = false;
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
  // Geometry and its compensation publish at most once per display frame.
  // Responder packets can arrive faster than the display, so consume only the
  // newest sample for the same fingers and keep older samples out of Yoga.
  const applyLatest = () => {
    const update = pending.current;
    pending.current = null;
    if (!update || session.current !== update.session || nativeFailed.current)
      return;
    const initial = update.session;
    const next = update.sample;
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
    const previous = applied.current;
    if (previous.density === density && previous.commit?.offset === offset)
      return;
    applied.current = {
      density,
      commit: {
        index: initial.anchor.index,
        generation: ++generation.current,
        offset,
      },
    };
    setLayout(applied.current);
  };
  const end = (commit: boolean) => {
    clearFrame();
    // A normal lift keeps the final sample. Termination leaves the last
    // rendered rows in place and cannot apply a retired responder packet.
    if (commit) applyLatest();
    pending.current = null;
    session.current = null;
    local.current.clear();
    setPinching(false);
  };
  const track = ({ nativeEvent }: GestureResponderEvent) => {
    const next = admittedPair(nativeEvent.touches);
    const owner = session.current;
    if (!next || !owner) return;
    if (owner.pair.id !== next.id) {
      clearFrame();
      pending.current = null;
      begin(next);
      return;
    }
    pending.current = { session: owner, sample: next };
    if (frame.current === null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        applyLatest();
      });
  };
  // The compensated scroll command uses the row height of this React commit,
  // not a later native onScroll callback from a previous frame.
  useLayoutEffect(() => {
    if (committed.current === layout) return;
    committed.current = layout;
    if (!layout.commit) return;
    if (nativeAnchor) handoff.stage(layout.commit, height);
    else scroll(layout.commit.offset, height);
  }, [layout, height, scroll, handoff, nativeAnchor]);
  return {
    density: layout.density,
    nativeCommit: nativeAnchor ? layout.commit : null,
    confirmCommit: handoff.settled,
    observeOffset: handoff.observeOffset,
    retireCommit: handoff.clear,
    height,
    pinching,
    isPinching: () => session.current !== null,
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
      onResponderRelease: () => end(true),
      onResponderTerminate: () => end(false),
      onResponderTerminationRequest: () => !session.current,
    },
  };
}
