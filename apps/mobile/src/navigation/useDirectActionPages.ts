import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import type {
  ScrollView,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';

type PageState = {
  owner: string;
  signature: string;
  index?: number;
  anchor?: string;
};
const choosePage = (pages: readonly (readonly string[])[], anchor?: string) =>
  Math.max(
    0,
    pages.findIndex(page => anchor !== undefined && page.includes(anchor)),
  );
const pagePoint = (index: number, extent: number, horizontal: boolean) =>
  horizontal ? { x: index * extent, y: 0 } : { x: 0, y: index * extent };

/** Both direct escape and non-native side pager retain the active action, not an
 * array index that can be reassigned by a route or action registration change. */
export function useDirectActionPages({
  owner,
  pages,
  extent,
  horizontal,
  isCurrent,
  preferred,
}: {
  readonly owner: string;
  readonly pages: readonly (readonly string[])[];
  readonly extent: number;
  readonly horizontal: boolean;
  readonly isCurrent: () => boolean;
  readonly preferred?: string;
}) {
  const signature = JSON.stringify([pages, extent]);
  const active = useRef<PageState>({
    owner,
    signature,
    index: choosePage(pages, preferred),
    anchor: preferred,
  });
  const [shown, setShown] = useState(active.current);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offset = useRef({
    owner,
    signature,
    point: pagePoint(choosePage(pages, preferred), extent, horizontal),
  });
  if (
    offset.current.owner !== owner ||
    offset.current.signature !== signature
  ) {
    offset.current = {
      owner,
      signature,
      point: pagePoint(
        choosePage(
          pages,
          active.current.owner === owner ? active.current.anchor : preferred,
        ),
        extent,
        horizontal,
      ),
    };
  }
  useLayoutEffect(() => {
    const previous = active.current;
    if (previous.owner === owner && previous.signature === signature) return;
    const index = choosePage(
      pages,
      previous.owner === owner ? previous.anchor : preferred,
    );
    const current = { owner, signature, index, anchor: pages[index]?.[0] };
    active.current = current;
    setShown(current);
    scroll.current?.scrollTo({
      ...pagePoint(index, extent, horizontal),
      animated: false,
    });
  }, [owner, signature, extent, horizontal, preferred, pages]);
  const index =
    shown.owner === owner && shown.signature === signature
      ? shown.index
      : undefined;
  return {
    scroll,
    index,
    initialOffset: offset.current.point,
    canActivate: (page: number, id: string) =>
      active.current.owner === owner &&
      active.current.signature === signature &&
      active.current.index === page &&
      pages[page]?.includes(id) === true &&
      isCurrent(),
    onScroll({
      nativeEvent: { contentOffset },
    }: NativeSyntheticEvent<NativeScrollEvent>) {
      if (
        !isCurrent() ||
        active.current.owner !== owner ||
        active.current.signature !== signature
      )
        return;
      const scrollOffset = horizontal ? contentOffset.x : contentOffset.y;
      const current = Math.round(scrollOffset / extent);
      const aligned =
        Math.abs(scrollOffset - current * extent) <= 0.5 &&
        current >= 0 &&
        current < pages.length;
      const next = {
        owner,
        signature,
        index: aligned ? current : undefined,
        anchor: aligned ? pages[current]?.[0] : active.current.anchor,
      };
      active.current = next;
      setShown(next);
    },
  };
}
