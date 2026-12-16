declare const process: { hrtime: { bigint(): bigint } };
declare const require: (name: string) => any;
const { setImmediate: nextTurn } = require('node:timers');
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { page } from '../../healthkit/commonObservations/testSupport/sync';
import type { HealthKitNativeModule } from '../../healthkit/types';
import { readonlyOpen } from '../../routes/overview/testSupport/overviewReadOnlySnapshotFixture';
import { openSqliteThreadConnection } from '../../../test-support/sqliteThreadConnection';
import { localDatabaseCommitWaitSql } from '../localDatabaseCommitWait';
import {
  configureScreenReads,
  observeScreenReads,
} from '../committedScreenRead';
import {
  openScreenReadStore,
  type JournalMode,
} from './screenReadsDuringHealthKitCommit';
import type { ScreenReadStore } from './screenReadsDuringHealthKitCommit';
import {
  startedToolEvent,
  syntheticTurn,
} from './toolAppendAttributionFixture';

/** #4065 workload on the screen-read store: HealthKit pages, Conversation
 * turns, a held page, timing helpers and the production screen reader. */
let workoutOffset = 0;
function workoutPage(count: number) {
  const offset = workoutOffset;
  workoutOffset += count;
  return Array.from({ length: count }, (_, index) => {
    const seq = offset + index;
    const startMs = Date.UTC(2025, 0) + seq * 3_600_000;
    return healthKitSample('workouts', {
      id: '00000000-0000-4000-8000-' + seq.toString(16).padStart(12, '0'),
      startDate: new Date(startMs).toISOString(),
      endDate: new Date(startMs + 30 * 60_000).toISOString(),
      value: 30,
    });
  });
}

/** Commits one page of new HealthKit workouts through the production sync. */
export function commitWorkoutPage(store: ScreenReadStore, count = 200) {
  const samples = workoutPage(count);
  return syncCommonObservationChanges({
    feature: 'workouts',
    repository: store.repository,
    healthKit: {
      querySampleChanges: (async () =>
        page({
          addedSamples: samples,
          cursor: `page-${workoutOffset}`,
          hasMore: false,
        })) as HealthKitNativeModule['querySampleChanges'],
    },
    permissionPreviouslyRequested: true,
    now: () => new Date(Date.UTC(2026, 11, 2) + workoutOffset).toISOString(),
  });
}

let turnOrder = 0;
/** One Conversation write: a tool event appended to the synthetic session. */
export function appendConversationTurn(store: ScreenReadStore) {
  turnOrder++;
  return store.conversation.appendToolEvent({
    ...syntheticTurn,
    event: {
      ...startedToolEvent,
      callId: `synthetic-call-${turnOrder}`,
      order: turnOrder,
    },
  });
}

const isWrite = (query: string) =>
  /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(query);
/** Monotonic high-resolution clock; Jest's RN preset coarsens performance.now. */
export const now = () => Number(process.hrtime.bigint()) / 1e6;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Holds a 200-workout page open: its second write statement on the native
 * worker waits `holdMs` before running. While held, the page owns the
 * writer connection inside its transaction, as a slow device commit does.
 * Resolves `held` when the hold starts and records the COMMIT time.
 */
export function holdWorkoutPage(store: ScreenReadStore, holdMs: number) {
  let started!: () => void;
  const held = new Promise<void>(resolve => (started = resolve));
  let holding = true;
  let writes = 0;
  let committedAt: number | undefined;
  // Hold before the second write: the page has already written a row, so its
  // transaction owns the writer and SQLite's write lock, as on a device.
  store.f.delayWorker(async query => {
    if (!holding || !isWrite(query) || ++writes < 2) return;
    holding = false;
    started();
    await sleep(holdMs);
  });
  const onControl = (query: string) => {
    if (/^COMMIT/i.test(query) && committedAt === undefined)
      committedAt = now();
  };
  store.f.observeControl(onControl);
  store.f.observeSubmit(onControl);
  const done = commitWorkoutPage(store).finally(() => {
    store.f.delayWorker(undefined);
    store.f.observeControl(undefined);
    store.f.observeSubmit(undefined);
  });
  return { held, done, committedAt: () => committedAt };
}

export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
export const round = (value: number) => Math.round(value * 100) / 100;
export { sleep };

/**
 * Installs the production screen reader for `store`: one read-only connection
 * to the same file that stays open, as `secureDatabase.ts` configures it.
 * Returns how many readers were opened and closed.
 */
export function installScreenReader(
  store: ScreenReadStore,
  options: { failOpen?: () => boolean; threaded?: boolean } = {},
) {
  const counts = { opened: 0, closed: 0, open: 0 };
  // node:sqlite runs reader SQL on this JS thread (native runs it on the
  // reader's own thread); measurements report it separately.
  const sqlOnJsThread = { ms: 0 };
  let writer: object | null = store.database;
  configureScreenReads({
    currentWriter: () => writer,
    isCurrentOwner: owner => writer !== null && owner === writer,
    readKey: async () => 'synthetic-key',
    open: () => {
      if (options.failOpen?.()) throw new Error('synthetic reader failure');
      counts.opened++;
      counts.open++;
      if (options.threaded) {
        // Its own thread with the app reader's 120 ms wait, as on device.
        const thread = openSqliteThreadConnection(store.f.filename, {
          readOnly: true,
          setup: [localDatabaseCommitWaitSql],
        });
        return {
          execute: (sql, bindings) => thread.execute(sql, bindings),
          interrupt: () => {},
          close: async () => {
            counts.closed++;
            counts.open--;
            await thread.close();
          },
        };
      }
      const reader = readonlyOpen(store.f.filename, () => {});
      return {
        // Like a native worker, each statement answers on a later turn.
        execute: async (sql, bindings) => {
          await new Promise(resolve => nextTurn(resolve));
          const started = now();
          try {
            return await reader.execute(sql, bindings);
          } finally {
            sqlOnJsThread.ms += now() - started;
          }
        },
        // node:sqlite runs each statement at once; nothing to interrupt.
        interrupt: () => {},
        close: () => {
          counts.closed++;
          counts.open--;
          reader.close?.();
        },
      };
    },
  });
  return {
    counts,
    sqlOnJsThread,
    retireWriter() {
      writer = null;
    },
    uninstall() {
      configureScreenReads(undefined);
    },
  };
}

export async function time<T>(run: () => Promise<T>) {
  const start = now();
  const value = await run();
  return { value, ms: now() - start, end: now() };
}

/** One store with the production screen reader per test; records which
 * connection answered each screen read. Closes both after each test. */
export function screenReaderStorePerTest() {
  const context = {
    store: undefined as unknown as ScreenReadStore,
    reader: undefined as unknown as ReturnType<typeof installScreenReader>,
    served: [] as string[],
    async open(
      journal: JournalMode = 'DELETE',
      options?: Parameters<typeof installScreenReader>[1],
    ) {
      context.store = await openScreenReadStore(journal, {
        threaded: options?.threaded === true,
      });
      context.reader = installScreenReader(context.store, options);
      context.served.length = 0;
      observeScreenReads(by => context.served.push(by));
    },
  };
  afterEach(async () => {
    observeScreenReads(undefined);
    context.reader?.uninstall();
    await sleep(0);
    await context.store?.f.close();
  });
  return context;
}
