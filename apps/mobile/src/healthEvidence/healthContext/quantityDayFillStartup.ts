import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { subscribeExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { subscribeHealthKitSyncProgress } from '../../healthkit/syncProgress';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';

/** Use the existing protected owner after first display. Never start HealthKit
 * access or make the tool wait for this optional background work. */
async function fillCurrentDatabase(active: () => boolean) {
  const [
    { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase },
    { fillHealthQuantityDayTotals },
  ] = await Promise.all([
    import('../../storage/secureDatabase'),
    import('./quantityDayFill'),
  ]);
  if (!active()) return;
  const database = await openLocalAgentMemoryDatabase();
  await fillHealthQuantityDayTotals(database, {
    active: () => active() && isCurrentLocalAgentMemoryDatabase(database),
  });
}

/** Coalesce foreground and import events, but remember a refresh during a
 * batch. Clear or retirement prevents queued work from repopulating old dates. */
export function observeHealthQuantityDayFill(fill = fillCurrentDatabase) {
  let live = true;
  let revision = 0;
  let running = false;
  let pending = false;
  const foreground = () => live && AppState.currentState === 'active';
  const request = () => {
    if (!foreground()) return;
    pending = true;
    if (running) return;
    running = true;
    const drain = async () => {
      try {
        while (pending && foreground()) {
          pending = false;
          const start = revision;
          try {
            await fill(() => foreground() && revision === start);
          } catch {
            // Raw reads remain available. Resume on the next foreground/import.
          }
        }
      } finally {
        running = false;
      }
    };
    drain();
  };
  const phase = subscribeToAppStateChanges(state => {
    if (state === 'active') request();
    else revision++;
  });
  const sync = subscribeHealthKitSyncProgress((_, event) => {
    if (event.type === 'runSettled') request();
  });
  const refresh = subscribeExplicitHealthDataRefresh(request);
  const clear = subscribeLocalDataClear(() => {
    revision++;
    pending = false;
  });
  request();
  return () => {
    live = false;
    phase.remove();
    sync();
    refresh();
    clear();
  };
}
