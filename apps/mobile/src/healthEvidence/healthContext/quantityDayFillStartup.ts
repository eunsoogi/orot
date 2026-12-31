import { AppState } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { firstDisplayAnswered } from '../../appEntry/coldOverviewTrace';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { subscribeExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { subscribeHealthKitSyncProgress } from '../../healthkit/syncProgress';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import { ensureStepEndIndex } from './stepEndIndex';

/** Use the existing protected owner after first display. Never start HealthKit
 * access or make the tool wait for this optional background work. */
async function onCurrentDatabase(
  active: () => boolean,
  work: (database: SqlDatabase, active: () => boolean) => Promise<unknown>,
) {
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('../../storage/secureDatabase');
  if (!active()) return;
  const database = await openLocalAgentMemoryDatabase();
  await work(
    database,
    () => active() && isCurrentLocalAgentMemoryDatabase(database),
  );
}

async function fillCurrentDatabase(active: () => boolean) {
  const { fillHealthQuantityDayTotals } = await import('./quantityDayFill');
  await onCurrentDatabase(active, (database, current) =>
    fillHealthQuantityDayTotals(database, { active: current }),
  );
}

/** Only later starts gain from the index, so this start is usable first. */
export async function indexStepEnds(active: () => boolean) {
  await firstDisplayAnswered();
  await onCurrentDatabase(active, ensureStepEndIndex);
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
