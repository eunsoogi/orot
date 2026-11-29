import { useCallback, useRef, useState } from 'react';
import { VirtualizedList } from 'react-native';
import { useScheduleInitialOffset } from './SchedulePinnedMaterial';
import { nativeScheduleAnchorAvailable } from './scheduleAnchorCommit';
import { useScheduleWeekPinch } from './useScheduleWeekPinch';
import { scheduleWeekAtOffset, scheduleWeekOffset } from './scheduleWeekLayout';

/** Keep scroll admission and logical viewport bookkeeping at the single list owner. */
export function useScheduleContinuousPosition(
  initial: number,
  fontScale: number,
  caption: number,
  viewportTop: () => number,
) {
  const list = useRef<InstanceType<typeof VirtualizedList>>(null);
  const nativeOffset = useScheduleInitialOffset(initial, fontScale, caption);
  const offset = useRef<number | null>(null);
  const entryPositionSettled = useRef(false);
  const keepViewport = () => {
    entryPositionSettled.current = true;
    nativeOffset.cancel();
  };
  const [visibleWeek, setVisibleWeek] = useState(initial);
  const nativeAnchor = nativeScheduleAnchorAvailable();
  const publish = (value: number, rowHeight: number) => {
    offset.current = value;
    setVisibleWeek(scheduleWeekAtOffset(value, rowHeight, caption));
  };
  const scroll = useCallback(
    (value: number, pinchHeight?: number) => {
      offset.current = value;
      nativeOffset.update(value);
      list.current?.scrollToOffset({ offset: value, animated: false });
      if (pinchHeight !== undefined)
        setVisibleWeek(scheduleWeekAtOffset(value, pinchHeight, caption));
    },
    [caption, nativeOffset],
  );
  const defaultHeight = useRef(92);
  const readOffset = () =>
    offset.current ??
    scheduleWeekOffset(initial, defaultHeight.current, caption);
  const {
    density,
    height,
    pinching,
    isPinching,
    responders,
    nativeCommit,
    confirmCommit,
    observeOffset,
    retireCommit,
  } = useScheduleWeekPinch({
    fontScale,
    caption,
    scroll,
    publish,
    nativeAnchor,
    currentOffset: readOffset,
    viewportTop: viewportTop,
  });
  defaultHeight.current = height;
  return {
    list,
    nativeOffset,
    offset,
    entryPositionSettled,
    keepViewport,
    visibleWeek,
    setVisibleWeek,
    nativeAnchor,
    scroll,
    density,
    height,
    pinching,
    isPinching,
    responders,
    nativeCommit,
    confirmCommit,
    observeOffset,
    retireCommit,
  };
}
