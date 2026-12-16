import { useLayoutEffect, useRef, type ComponentRef } from 'react';
import { findNodeHandle, type Pressable, type View } from 'react-native';
import { focusedRecentRecordOrdinal } from './recentRecordNativeFocus';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { useNavigationRouteScrollPosition } from '../navigation/NavigationRouteScrollView';
import type { RecentRecordEntry } from './RecordsRecentTimeline';
import { recentRecordIdentity } from './useRecentVisibleMerge';

type Row = ComponentRef<typeof Pressable>;
type MeasuredRow = Readonly<{
  id: string;
  node: Row;
  y: number;
  height: number;
}>;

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
  const top = content?.y;
  const bottom = content ? content.y + content.height : undefined;
  const scope = useRef<ComponentRef<typeof View> | null>(null);
  const rows = useRef(new Map<string, Row>());
  const sampledRecords = useRef(records);
  useLayoutEffect(() => {
    sampledRecords.current = records;
  }, [records]);
  const refs = useRef(new Map<string, (node: Row | null) => void>());
  const ready = useRef<{
    measured: ReadonlyMap<string, MeasuredRow>;
    scope: ComponentRef<typeof View> | null;
    content: ComponentRef<typeof View>;
    geometry: string;
  } | null>(null);
  const take = useRef(() => {});
  useLayoutEffect(() => {
    let live = true;
    const current = () => live;
    if (!active || !scroll || top === undefined || bottom === undefined) {
      ready.current = null;
      return;
    }
    const geometry = (viewport: {
      x: number;
      y: number;
      width: number;
      height: number;
    }) =>
      [
        content?.x,
        content?.width,
        top,
        bottom,
        viewport.x,
        viewport.y,
        viewport.width,
        viewport.height,
      ].join(':');
    if (!provisional) {
      const anchor = ready.current;
      ready.current = null;
      const viewport = scroll.readViewport();
      if (
        !anchor ||
        viewport?.content !== anchor.content ||
        geometry(viewport) !== anchor.geometry ||
        scope.current !== anchor.scope
      )
        return;
      // Layout samples are in scroll-content coordinates. Reproject onto the
      // latest offset without waiting for a new native sample on every scroll.
      const { offset } = viewport;
      const visibleTop = offset + Math.max(0, top - viewport.y);
      const visibleBottom =
        offset + Math.min(viewport.height, bottom - viewport.y);
      if (visibleBottom <= visibleTop) return;
      const place = scroll.capture(true);
      const owns = () => {
        if (!current() || scope.current !== anchor.scope) return false;
        const latest = scroll.readViewport();
        return (
          latest?.content === anchor.content &&
          geometry(latest) === anchor.geometry
        );
      };
      const frame = requestAnimationFrame(() => {
        if (!owns()) return;
        const mounted = [...anchor.measured.values()]
          .sort((a, b) => a.y - b.y)
          .filter(
            row =>
              rows.current.get(row.id) === row.node &&
              row.y + row.height > visibleTop &&
              row.y < visibleBottom,
          );
        if (!mounted.length) return;
        const tagged = mounted.flatMap(row => {
          const tag = findNodeHandle(row.node);
          return typeof tag === 'number' ? [{ ...row, tag }] : [];
        });
        const scopeTag = (anchor.scope && findNodeHandle(anchor.scope)) ?? null;
        focusedRecentRecordOrdinal(
          scopeTag,
          tagged.map(row => row.tag),
        ).then(ordinal => {
          const picked = ordinal === null ? mounted[0]! : tagged[ordinal]!;
          const ownsRow = () =>
            owns() && rows.current.get(picked.id) === picked.node;
          if (!ownsRow()) return;
          picked.node.measureLayout(anchor.content, (_x, y, _width, height) => {
            if (!Number.isFinite(y) || height <= 0 || !ownsRow()) return;
            const delta = y - picked.y;
            if (Math.abs(delta) > 0.5) place(ownsRow, delta);
          });
        });
      });
      return () => {
        live = false;
        cancelAnimationFrame(frame);
      };
    }

    let sample = 0;
    const capture = () => {
      const batch = ++sample;
      const viewport = scroll.readViewport();
      const capturedScope = scope.current;
      ready.current = null;
      if (!viewport) return;
      const sampled = sampledRecords.current;
      const measured = new Map<string, MeasuredRow>();
      ready.current = {
        measured,
        scope: capturedScope,
        content: viewport.content,
        geometry: geometry(viewport),
      };
      for (const row of sampled) {
        const id = recentRecordIdentity(row);
        const node = rows.current.get(id);
        if (!node) continue;
        node.measureLayout(viewport.content, (_x, y, _width, height) => {
          if (
            !current() ||
            batch !== sample ||
            rows.current.get(id) !== node ||
            !Number.isFinite(y) ||
            height <= 0
          )
            return;
          measured.set(id, { id, node, y, height });
        });
      }
    };
    take.current = capture;
    capture();
    return () => {
      live = false;
      take.current = () => {};
    };
  }, [active, bottom, content?.width, content?.x, top, provisional, scroll]);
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
