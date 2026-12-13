import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
} from 'react-native';

type Photo = { readonly id: string };
type Owner = { readonly scope: string };
const clamp = (index: number, count: number) =>
  Math.max(0, Math.min(count - 1, index));

/** One local cursor for one meal and ordered photo set. Old native events
 * cannot change a remounted or recycled pager, even if its width matches. */
export function useMealPhotoPager(
  mealId: string,
  photos: readonly Photo[],
  current?: () => boolean,
  measureBeforeGestureAdmission = false,
) {
  const scope = JSON.stringify([mealId, photos.map(photo => photo.id)]);
  const owner = useMemo(() => ({ scope }), [scope]);
  const [chosen, setChosen] = useState<{
    mealId: string;
    id?: string;
    index: number;
  }>();
  const [width, setWidth] = useState(0);
  const matching = chosen?.mealId === mealId ? chosen : undefined;
  const found = matching?.id
    ? photos.findIndex(photo => photo.id === matching.id)
    : -1;
  const page = found >= 0 ? found : clamp(matching?.index ?? 0, photos.length);

  const pager = useRef<ComponentRef<typeof ScrollView>>(null);
  const active = useRef<Owner | undefined>(owner);
  const size = useRef(0);
  const position = useRef(page);
  position.current = page;
  const config = useRef({ count: photos.length, current });
  config.current = { count: photos.length, current };
  const pendingRestore = useRef(false);
  const dragging = useRef<Owner | undefined>(undefined);
  const frame = useRef(0);

  const scrollTo = useCallback((source: Owner, captured?: () => boolean) => {
    if (
      active.current !== source ||
      captured?.() === false ||
      config.current.current?.() === false
    )
      return;
    pager.current?.scrollTo({
      x: position.current * size.current,
      animated: false,
    });
  }, []);

  useLayoutEffect(() => {
    active.current = owner;
    dragging.current = undefined;
    pendingRestore.current = config.current.count > 1 && size.current > 0;
    if (pendingRestore.current)
      frame.current = requestAnimationFrame(() => scrollTo(owner));
    return () => {
      active.current = undefined;
      dragging.current = undefined;
      pendingRestore.current = false;
      cancelAnimationFrame(frame.current);
    };
  }, [owner, scrollTo]);

  const isCurrent = () =>
    active.current === owner &&
    current?.() !== false &&
    config.current.current?.() !== false;
  const select = (index: number) => {
    const next = clamp(index, photos.length);
    position.current = next;
    setChosen({ mealId, id: photos[next]?.id, index: next });
  };
  function onLayout({ nativeEvent }: LayoutChangeEvent) {
    // Measuring a mounted card does not authorize reading the photo or moving its pager.
    // A later owner admission may not trigger a second native layout event.
    if (
      active.current !== owner ||
      (!measureBeforeGestureAdmission && !isCurrent())
    )
      return;
    const next = nativeEvent.layout.width;
    if (next <= 0 || next === size.current) return;
    pendingRestore.current =
      photos.length > 1 && (size.current > 0 || position.current > 0);
    dragging.current = undefined;
    size.current = next;
    setWidth(next);
    cancelAnimationFrame(frame.current);
    // Coalesced resizes may not produce a size event at the final width.
    if (pendingRestore.current)
      frame.current = requestAnimationFrame(() => {
        if (pendingRestore.current) scrollTo(owner, current);
      });
  }
  function onContentSizeChange(contentWidth: number) {
    if (
      !isCurrent() ||
      !pendingRestore.current ||
      Math.abs(contentWidth - size.current * photos.length) >= 1
    )
      return;
    pendingRestore.current = false;
    scrollTo(owner, current);
  }
  function onScrollBeginDrag() {
    if (!isCurrent() || photos.length < 2) return false;
    pendingRestore.current = false;
    dragging.current = owner;
    return true;
  }
  function onMomentumScrollEnd({
    nativeEvent,
  }: NativeSyntheticEvent<NativeScrollEvent>) {
    if (
      !isCurrent() ||
      dragging.current !== owner ||
      size.current <= 0 ||
      Math.abs(nativeEvent.layoutMeasurement.width - size.current) >= 1
    )
      return;
    dragging.current = undefined;
    select(Math.round(nativeEvent.contentOffset.x / size.current));
  }
  function moveBy(offset: number) {
    if (!isCurrent() || photos.length < 2) return;
    dragging.current = undefined;
    select(position.current + offset);
    scrollTo(owner, current);
  }
  return {
    scope,
    page,
    width,
    pager,
    isCurrent,
    moveBy,
    onLayout,
    onContentSizeChange,
    onScrollBeginDrag,
    onMomentumScrollEnd,
  };
}
