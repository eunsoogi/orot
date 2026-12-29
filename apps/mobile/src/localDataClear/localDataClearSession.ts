import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import {
  LocalDataClearRefused,
  type LocalDataClearRefusal,
} from './localDataClearActivity';

export type LocalDataClearStatus =
  | 'idle'
  | 'running'
  | 'removed'
  | 'pending'
  | 'unsettled'
  | 'failed'
  | LocalDataClearRefusal;

type Session = {
  readonly status: LocalDataClearStatus;
  /** Changes when the records are gone, to mount every screen anew. */
  readonly epoch: number;
  /** Counts status changes, so the same refusal twice is two results. */
  readonly change: number;
};

let session: Session = { status: 'idle', epoch: 0, change: 0 };
let announcedChange = 0;
const listeners = new Set<() => void>();
const publish = (next: Pick<Session, 'status'> & Partial<Session>) => {
  const changed = next.status !== session.status;
  session = { ...session, ...next, change: session.change + Number(changed) };
  listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The state outlives its screen, so leaving the app, locking the phone or the
 * remount after a clear never changes what the screen says. */
export const useLocalDataClearStatus = () =>
  useSyncExternalStore(subscribe, () => session.status);
export const useLocalDataClearEpoch = () =>
  useSyncExternalStore(subscribe, () => session.epoch);

/** Speaks each status once. The session remembers it, so neither the remount
 * after a clear nor a return to the app reads a shown message again. */
export function useAnnounceLocalDataClear(message: string | null) {
  const change = useSyncExternalStore(subscribe, () => session.change);
  useEffect(() => {
    if (!message || change === announcedChange) return;
    announcedChange = change;
    // iOS does not implement accessibilityLiveRegion.
    if (Platform.OS === 'ios')
      AccessibilityInfo.announceForAccessibility(message);
  }, [change, message]);
}

/** True while the screens mounted after a clear still have to report it. */
export const reportsLocalDataClear = () =>
  ['removed', 'pending', 'unsettled'].includes(session.status);

/** The row in Settings opens the explanation again, not the last result. */
export function openLocalDataClear() {
  if (!['running', 'unsettled'].includes(session.status))
    publish({ status: 'idle' });
}

/** Forgets a reported result when its screen closes. The remount after a clear
 * also closes a screen, but that one belongs to an earlier epoch. */
export function useLocalDataClearReport() {
  useEffect(() => {
    const { epoch } = session;
    return () => {
      if (session.epoch === epoch) openLocalDataClear();
    };
  }, []);
}

/** Runs one clear for the whole app and never rejects. */
export async function startLocalDataClear() {
  if (session.status === 'running') return;
  publish({ status: 'running' });
  try {
    const { removeAllLocalDataWithMemory } =
      require('../memory/removeAllLocalDataWithMemory') as typeof import('../memory/removeAllLocalDataWithMemory');
    const { files } = await removeAllLocalDataWithMemory();
    publish({ status: files, epoch: session.epoch + 1 });
  } catch (error) {
    publish({
      status: error instanceof LocalDataClearRefused ? error.reason : 'failed',
    });
  }
}
