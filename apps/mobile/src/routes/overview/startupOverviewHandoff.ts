import { createContext } from 'react';
import type { StartupOverviewLoan } from '../../storage/startupOverviewProjection';
import type { OverviewProjectionPublication } from '../../storage/overviewReadContinuity';
import { observeOverviewReturnRead } from './overviewReturnReadDiagnostics';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import type { StoredFirstDisplay } from './storedFirstDisplay';
import { deviceTimeZone } from '../../i18n/civilTime';

type Prepare = (
  now: Date,
  controller: AbortController,
) => Promise<StartupOverviewLoan | undefined>;
type Task = {
  readonly now: Date;
  readonly controller: AbortController;
  readonly pending: ReturnType<Prepare>;
  readonly windowKey: string;
  taken: boolean;
};

function localWindowKey(date: Date) {
  return date.toDateString() + '|' + deviceTimeZone();
}

/** One projection per appearance entry. The initial focused consumer borrows
 * its exact query clock and the normal publish path; no later tab can reuse it. */
export function createStartupOverviewHandoff() {
  let task: Task | undefined;
  let stored: StoredFirstDisplay | undefined;
  const readers = new Set<() => void>();
  return {
    /** What the parts beside the charts draw until their own read answers. */
    stored: {
      get: () => stored,
      subscribe(reader: () => void) {
        readers.add(reader);
        return () => {
          readers.delete(reader);
        };
      },
      offer(next: StoredFirstDisplay) {
        stored = next;
        readers.forEach(reader => reader());
      },
    },
    prepare(read: Prepare) {
      if (task) return;
      const now = new Date();
      const controller = new AbortController();
      const pending = Promise.resolve()
        .then(() => read(now, controller))
        .catch(() => undefined);
      task = {
        now,
        controller,
        pending,
        windowKey: localWindowKey(now),
        taken: false,
      };
    },
    expireUnclaimed() {
      if (!task?.taken) {
        task?.controller.abort();
        task = undefined;
      }
    },
    dispose() {
      task?.controller.abort();
      task = undefined;
    },
    take(
      signal: AbortSignal,
      consumerCurrent: () => boolean,
      refreshWindow: () => void,
    ) {
      const exact = task;
      if (
        !exact ||
        exact.taken ||
        exact.controller.signal.aborted ||
        signal.aborted
      )
        return;
      if (localWindowKey(new Date()) !== exact.windowKey) {
        exact.controller.abort();
        task = undefined;
        return;
      }
      exact.taken = true;
      const retire = () => {
        signal.removeEventListener('abort', retire);
        exact.controller.abort();
        if (task === exact) task = undefined;
      };
      signal.addEventListener('abort', retire, { once: true });
      const consumerLive = () => !signal.aborted && consumerCurrent();
      const current = () =>
        consumerLive() && localWindowKey(new Date()) === exact.windowKey;
      return {
        now: exact.now,
        /** An unadopted request clock must not constrain the normal retry. */
        restart() {
          if (consumerLive()) refreshWindow();
        },
        async publish(
          publish: OverviewProjectionPublication<SelectedOverviewSnapshot>,
        ) {
          try {
            const localSignal = exact.controller.signal;
            const loan = await whileCurrent(exact.pending, localSignal);
            if (
              !loan ||
              !current() ||
              exact.controller.signal.aborted ||
              !(await whileCurrent(
                loan.confirm().catch(() => false),
                localSignal,
              )) ||
              !current() ||
              !loan.current()
            )
              return false;
            if (loan.traceAttempt !== undefined)
              publish(loan.snapshot, loan.continuity, loan.traceAttempt);
            else if (loan.continuity) publish(loan.snapshot, loan.continuity);
            else publish(loan.snapshot);
            return true;
          } finally {
            retire();
          }
        },
      };
    },
  };
}

async function whileCurrent<T>(pending: Promise<T>, signal: AbortSignal) {
  if (signal.aborted) return;
  let retire!: () => void;
  const cancelled = new Promise<undefined>(resolve => {
    retire = () => resolve(undefined);
    signal.addEventListener('abort', retire, { once: true });
  });
  try {
    return await Promise.race([pending, cancelled]);
  } finally {
    signal.removeEventListener('abort', retire);
  }
}

type CanonicalProjection =
  typeof import('../../storage/secureDatabase').readIsolatedOverview;
type StockReader = (
  ...args: Parameters<CanonicalProjection>
) => ReturnType<CanonicalProjection>;
type FirstRead = ReturnType<
  ReturnType<typeof createStartupOverviewHandoff>['take']
>;

/** Read encrypted local data on entry without invoking permission or sync flows.
 * Refused or stale warm work never changes the ordinary reader's denial path. */
export async function readStartupOrCanonicalOverview(
  warm: FirstRead,
  read: StockReader | undefined,
  ...args: Parameters<StockReader>
) {
  if (warm) {
    if (await warm.publish(args[2])) return 'published';
    warm.restart();
    return 'discarded';
  }
  if (!read) return;
  const [now, signal, publish, ...admission] = args;
  return observeOverviewReturnRead(publish, traced =>
    read(now, signal, traced, ...admission),
  );
}

export const StartupOverviewContext = createContext<
  ReturnType<typeof createStartupOverviewHandoff> | undefined
>(undefined);
