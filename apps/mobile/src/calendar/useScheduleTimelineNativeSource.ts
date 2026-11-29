import { useLayoutEffect, useRef } from 'react';
import type { ScheduleTimelineViewSession } from './useScheduleTimelineViewSession';
import type { ScheduleTimelineSourceLease } from './scheduleTimelineProjection';

export type SourceReady = { sessionRevision: number; sourceOwner: string };
export type NativeScheduleSource = ScheduleTimelineSourceLease & {
  readonly value: string;
};

export function isScheduleSourceToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      value,
    )
  );
}

/** A source-ready event grants one readonly scope for the exact native route
 * session. New/ended owners synchronously retire the prior held range. */
export function useScheduleTimelineNativeSource(
  session: ScheduleTimelineViewSession | null,
  onSource: (source: NativeScheduleSource) => void,
) {
  const seen = useRef<{
    session: ScheduleTimelineViewSession;
    values: Set<string>;
  } | null>(null);
  const held = useRef<{
    source: NativeScheduleSource;
    session: ScheduleTimelineViewSession;
    retire: () => void;
  } | null>(null);
  useLayoutEffect(
    () => () => {
      if (held.current?.session !== session) return;
      held.current?.retire();
      held.current = null;
      if (seen.current?.session === session) seen.current = null;
    },
    [session],
  );
  return (value: SourceReady) => {
    if (
      !session?.mounted() ||
      value.sessionRevision !== session.revision ||
      !isScheduleSourceToken(value.sourceOwner)
    )
      return;
    if (seen.current?.session !== session)
      seen.current = { session, values: new Set() };
    const admitted = value.sourceOwner.toLowerCase();
    if (seen.current.values.has(admitted)) return;
    seen.current.values.add(admitted);
    held.current?.retire();
    const listeners = new Set<() => void>();
    let active = true;
    const source: NativeScheduleSource = {
      value: value.sourceOwner,
      current: () => active && session.mounted(),
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    held.current = {
      source,
      session,
      retire() {
        if (!active) return;
        active = false;
        for (const listener of listeners) listener();
      },
    };
    onSource(source);
  };
}
