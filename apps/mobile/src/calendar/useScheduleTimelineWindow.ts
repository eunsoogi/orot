import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  readScheduleTimelineWindow,
  type ScheduleTimelineWindow,
} from './scheduleTimelineWindow';

type Input = Omit<Parameters<typeof readScheduleTimelineWindow>[0], 'settle'>;
const empty = () => null;
const noSubscription = () => () => undefined;

/** An untouched fallback may remain mounted while the new native presentation is not admitted. */
export function useScheduleTimelineWindow(
  input: Partial<Input> & Pick<Input, 'week' | 'linkedAppointment'>,
) {
  const { authority, bridge, scope, nativeSource, week, linkedAppointment } =
    input;
  const generation = useSyncExternalStore(
    authority?.subscribe ?? noSubscription,
    authority?.getSnapshot ?? empty,
  );
  const [slot, update] = useState<{
    owner: Input;
    window: ScheduleTimelineWindow;
  } | null>(null);
  useLayoutEffect(() => {
    if (
      !authority ||
      !bridge ||
      !scope?.current() ||
      !nativeSource?.current() ||
      !generation
    )
      return;
    let attached = true;
    const owner = {
      authority,
      bridge,
      scope,
      nativeSource,
      week,
      linkedAppointment,
    };
    let started = false;
    let settled = false;
    let dispose: (() => void) | undefined;
    const synchronize = () => {
      if (AppState.currentState !== 'active') {
        // Abort unfinished work. A certified, already delivered snapshot can park.
        if (started && !settled) {
          started = false;
          dispose?.();
          dispose = undefined;
        }
        return;
      }
      if (started) return;
      started = true;
      dispose = readScheduleTimelineWindow({
        ...owner,
        settle: value => {
          settled = value !== null;
          if (attached) update(value ? { owner, window: value } : null);
        },
      });
    };
    const phase = AppState.addEventListener('change', synchronize);
    synchronize();
    return () => {
      attached = false;
      phase.remove();
      dispose?.();
    };
  }, [
    authority,
    bridge,
    scope,
    nativeSource,
    week,
    linkedAppointment,
    generation,
  ]);
  return slot?.owner.week === week &&
    slot.owner.authority === authority &&
    slot.owner.bridge === bridge &&
    slot.owner.scope === scope &&
    slot.owner.nativeSource === nativeSource &&
    slot.owner.linkedAppointment === linkedAppointment &&
    slot.window.source.current()
    ? slot.window
    : null;
}
