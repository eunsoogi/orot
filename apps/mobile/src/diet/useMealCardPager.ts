import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
} from 'react-native';

/** Preserves the selected photo across layout changes and accepts momentum only for a current drag. */
export function useMealCardPager(photoCount: number) {
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(0);
  const pager = useRef<ComponentRef<typeof ScrollView>>(null);
  const currentPage = useRef(0);
  const measuredWidth = useRef(0);
  const pendingRestore = useRef(false);
  const dragging = useRef(false);
  const restoreFrame = useRef(0);

  function scrollToSelected() {
    pager.current?.scrollTo({
      x: currentPage.current * measuredWidth.current,
      animated: false,
    });
  }

  useLayoutEffect(() => () => cancelAnimationFrame(restoreFrame.current), []);

  function selectPage(index: number) {
    const selected = Math.max(0, Math.min(photoCount - 1, index));
    currentPage.current = selected;
    setPage(selected);
  }

  function onLayout({ nativeEvent }: LayoutChangeEvent) {
    const next = nativeEvent.layout.width;
    if (next <= 0 || next === measuredWidth.current) return;
    pendingRestore.current =
      photoCount > 1 && (measuredWidth.current > 0 || currentPage.current > 0);
    dragging.current = false;
    measuredWidth.current = next;
    setWidth(next);
    cancelAnimationFrame(restoreFrame.current);
    if (pendingRestore.current) {
      // Even coalesced width changes can return to the same content size without a size event.
      restoreFrame.current = requestAnimationFrame(() => {
        if (pendingRestore.current) scrollToSelected();
      });
    }
  }

  function onContentSizeChange(contentWidth: number) {
    if (
      !pendingRestore.current ||
      Math.abs(contentWidth - measuredWidth.current * photoCount) >= 1
    )
      return;
    // Retry at the confirmed width in case the frame fallback ran before native layout.
    pendingRestore.current = false;
    scrollToSelected();
  }

  function onScrollBeginDrag() {
    pendingRestore.current = false;
    dragging.current = true;
  }

  function onMomentumScrollEnd({
    nativeEvent,
  }: NativeSyntheticEvent<NativeScrollEvent>) {
    const pageWidth = measuredWidth.current;
    if (
      !dragging.current ||
      pageWidth <= 0 ||
      Math.abs(nativeEvent.layoutMeasurement.width - pageWidth) >= 1
    )
      return;
    dragging.current = false;
    selectPage(Math.round(nativeEvent.contentOffset.x / pageWidth));
  }

  function moveBy(offset: number) {
    dragging.current = false;
    selectPage(currentPage.current + offset);
    scrollToSelected();
  }

  return {
    page,
    width,
    pager,
    moveBy,
    onLayout,
    onContentSizeChange,
    onScrollBeginDrag,
    onMomentumScrollEnd,
  };
}
