import { CalendarAutoSyncController } from './calendarAutoSync';
import type { CalendarAccessState, CalendarBridge } from './types';

interface SharedCalendarEntry {
  readonly controller: CalendarAutoSyncController;
  activeRefs: number;
}

const sharedControllers = new WeakMap<CalendarBridge, SharedCalendarEntry>();

function getOrCreateEntry(bridge: CalendarBridge): SharedCalendarEntry {
  const existing = sharedControllers.get(bridge);
  if (existing) return existing;
  const created: SharedCalendarEntry = {
    controller: new CalendarAutoSyncController(bridge),
    activeRefs: 0,
  };
  sharedControllers.set(bridge, created);
  return created;
}

/**
 * Returns the one CalendarAutoSyncController owned for a bridge across the app
 * runtime and first-run onboarding, so EventKit store subscriptions and reads
 * are never duplicated while test bridges remain isolated by WeakMap identity.
 */
export function getSharedCalendarAutoSyncController(
  bridge: CalendarBridge,
): CalendarAutoSyncController {
  return getOrCreateEntry(bridge).controller;
}

/**
 * Reference-counted start/stop for the shared controller. Calling release more
 * than once is a no-op; the controller stops only when the last active owner
 * releases it.
 */
export function acquireSharedCalendarAutoSync(
  bridge: CalendarBridge,
): () => void {
  const entry = getOrCreateEntry(bridge);
  const first = entry.activeRefs === 0;
  entry.activeRefs += 1;
  if (first) entry.controller.start().catch(() => {});
  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.activeRefs = Math.max(0, entry.activeRefs - 1);
    if (entry.activeRefs === 0) entry.controller.stop();
  };
}

export type SharedCalendarSyncOutcome =
  | { readonly status: 'synced'; readonly access: 'fullAccess' }
  | {
      readonly status: 'declined';
      readonly access: Exclude<CalendarAccessState, 'fullAccess'>;
    }
  | { readonly status: 'failed'; readonly access?: CalendarAccessState };

/**
 * Requests EventKit access and awaits the first upcoming-events read through
 * the shared controller. `onAccessResolved` fires as soon as iOS settles the
 * permission alert, before the upcoming-events query finishes, so onboarding
 * can show circular progress during a slow initial read.
 */
export async function requestSharedCalendarAccessAndSync(
  bridge: CalendarBridge,
  onAccessResolved?: (access: CalendarAccessState) => void,
): Promise<SharedCalendarSyncOutcome> {
  const controller = getSharedCalendarAutoSyncController(bridge);
  const release = acquireSharedCalendarAutoSync(bridge);
  let resolvedAccess: CalendarAccessState | null = null;
  const unsubscribe = controller.subscribe(() => {
    if (resolvedAccess !== null) return;
    const access = controller.getSnapshot().access;
    if (access && access !== 'notDetermined') {
      resolvedAccess = access;
      onAccessResolved?.(access);
    }
  });
  try {
    const access = await controller.requestAccess();
    if (access === null) return { status: 'failed' };
    if (resolvedAccess === null) {
      resolvedAccess = access;
      onAccessResolved?.(access);
    }
    if (access !== 'fullAccess') return { status: 'declined', access };
    return controller.getSnapshot().error
      ? { status: 'failed', access }
      : { status: 'synced', access };
  } finally {
    unsubscribe();
    release();
  }
}

/** Re-runs the shared controller's upcoming-events read without asking for access. */
export async function syncSharedCalendarOnly(
  bridge: CalendarBridge,
): Promise<SharedCalendarSyncOutcome> {
  const controller = getSharedCalendarAutoSyncController(bridge);
  const release = acquireSharedCalendarAutoSync(bridge);
  try {
    await controller.refresh();
    const snapshot = controller.getSnapshot();
    if (snapshot.error) {
      return { status: 'failed', access: snapshot.access ?? undefined };
    }
    if (snapshot.access === 'fullAccess') {
      return { status: 'synced', access: 'fullAccess' };
    }
    return snapshot.access
      ? { status: 'declined', access: snapshot.access }
      : { status: 'failed' };
  } finally {
    release();
  }
}
