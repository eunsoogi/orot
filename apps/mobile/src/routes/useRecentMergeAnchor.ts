import { useLayoutEffect, useRef, type ComponentRef } from 'react';
import { findNodeHandle, type Pressable, type View } from 'react-native';
import { focusedRecentRecordOrdinal } from './recentRecordNativeFocus';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { useNavigationRouteScrollPosition } from '../navigation/NavigationRouteScrollView';
import type { RecentRecordEntry } from './RecordsRecentTimeline';
import { recentRecordIdentity } from './useRecentVisibleMerge';

type Row = ComponentRef<typeof Pressable>;
type VisibleRow = Readonly<{ id: string; node: Row; y: number }>;

/** Retained native rows remain the same accessibility elements. On the one
 * provisional-to-certified reflow, compensate for content inserted above the
 * currently focused retained row, or the first visible retained row. */
export function useRecentMergeAnchor(
  records: readonly RecentRecordEntry[],
  provisional: boolean,
  active: boolean,
) {
  const scroll = useNavigationRouteScrollPosition();
  const content = useNavigationContentFrame()?.availableContentFrame;
  const scope = useRef<ComponentRef<typeof View> | null>(null);
  const rows = useRef(new Map<string, Row>());
  const sampledRecords = useRef(records);
  useLayoutEffect(() => {
    sampledRecords.current = records;
  }, [records]);
  const refs = useRef(new Map<string, (node: Row | null) => void>());
  const ready = useRef<{
    visible: readonly VisibleRow[];
    scope: ComponentRef<typeof View> | null;
    place: ReturnType<NonNullable<typeof scroll>['capture']>;
  } | null>(null);
  const take = useRef(() => {});
  const phase = useRef(0);
  useLayoutEffect(() => {
    const generation = ++phase.current;
    const current = () => generation === phase.current;
    const top = content?.y;
    const bottom = content ? content.y + content.height : undefined;
    if (!active || !scroll || top === undefined || bottom === undefined) {
      ready.current = null;
      return;
    }
    if (!provisional) {
      const anchor = ready.current;
      ready.current = null;
      if (!anchor || scope.current !== anchor.scope) return;
      const owns = () => current() && scope.current === anchor.scope;
      const frame = requestAnimationFrame(() => {
        if (!owns()) return;
        const mounted = anchor.visible.filter(
          row => rows.current.get(row.id) === row.node,
        );
        if (!mounted.length) return;
        const tagged = mounted.flatMap(row => {
          const tag = findNodeHandle(row.node);
          return tag === null ? [] : [{ ...row, tag }];
        });
        const scopeTag = anchor.scope ? findNodeHandle(anchor.scope) : null;
        void focusedRecentRecordOrdinal(
          scopeTag,
          tagged.map(row => row.tag),
        ).then(ordinal => {
          const picked = ordinal === null ? mounted[0]! : tagged[ordinal]!;
          const ownsRow = () =>
            owns() && rows.current.get(picked.id) === picked.node;
          if (!ownsRow()) return;
          picked.node.measureInWindow((_x, y, _width, height) => {
            if (!Number.isFinite(y) || height <= 0 || !ownsRow()) return;
            const delta = y - picked.y;
            if (Math.abs(delta) > 0.5) anchor.place(ownsRow, delta);
          });
        });
      });
      return () => {
        phase.current++;
        cancelAnimationFrame(frame);
      };
    }

    let sample = 0;
    const capture = () => {
      const batch = ++sample;
      const place = scroll.capture(true);
      const capturedScope = scope.current;
      // Sample the last committed rows. A later harmless React render must
      // not retire the one native focus request for a completed merge.
      const sampled = sampledRecords.current;
      const visible: VisibleRow[] = [];
      const scan = (index: number) => {
        if (!current() || batch !== sample) return;
        const row = sampled[index];
        if (!row) {
          ready.current = visible.length
            ? { visible, scope: capturedScope, place }
            : null;
          return;
        }
        const id = recentRecordIdentity(row);
        const node = rows.current.get(id);
        if (!node) return scan(index + 1);
        node.measureInWindow((_x, y, _width, height) => {
          if (!current() || batch !== sample) return;
          if (
            !Number.isFinite(y) ||
            height <= 0 ||
            y + height <= top ||
            y >= bottom
          )
            return scan(index + 1);
          visible.push({ id, node, y });
          scan(index + 1);
        });
      };
      scan(0);
    };
    take.current = capture;
    const unobserve = scroll.observeViewportScroll(capture);
    capture();
    return () => {
      phase.current++;
      take.current = () => {};
      unobserve();
    };
  }, [
    active,
    content?.height,
    content?.width,
    content?.x,
    content?.y,
    provisional,
    scroll,
  ]);
  return {
    scope,
    refFor(record: RecentRecordEntry) {
      const id = recentRecordIdentity(record);
      const previous = refs.current.get(id);
      if (previous) return previous;
      const ref = (node: Row | null) => {
        if (node) rows.current.set(id, node);
        else {
          rows.current.delete(id);
          refs.current.delete(id);
        }
      };
      refs.current.set(id, ref);
      return ref;
    },
    onLayout: () => take.current(),
  };
}
