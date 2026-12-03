/** Retry one missed external navigation settlement, never a Daily attempt's own denial. */
export function createDailyReminderNavigationWake(input: {
  isSettled: () => boolean;
  canWake: () => boolean;
  retry: () => void;
}) {
  let revision = 0;
  let waiting = false;
  let usedCatchup = false;
  let queued = false;
  let ownedNavigation = false;
  let current: { revision: number; busy: boolean } | undefined;

  function wake() {
    if (queued || !input.canWake()) return;
    waiting = false;
    queued = true;
    Promise.resolve().then(() => {
      queued = false;
      if (input.canWake()) input.retry();
    });
  }

  return {
    // The daily drain serializes these attempts, including cleanup and restore.
    async attempt(work: () => Promise<void>) {
      const attempt = { revision, busy: false };
      current = attempt;
      waiting = false;
      try {
        await work();
      } finally {
        current = undefined;
        if (!attempt.busy) {
          usedCatchup = false;
        } else {
          waiting = true;
          if (
            !usedCatchup &&
            attempt.revision !== revision &&
            input.isSettled()
          ) {
            usedCatchup = true;
            wake();
          }
        }
      }
    },
    async confirm<T>(work: () => Promise<T>) {
      ownedNavigation = true;
      try {
        return await work();
      } finally {
        ownedNavigation = false;
      }
    },
    busy() {
      if (current) current.busy = true;
    },
    settled() {
      if (ownedNavigation || !input.isSettled()) return;
      revision += 1;
      if (!current && waiting) {
        // An independent settled update can start a new bounded attempt.
        usedCatchup = false;
        wake();
      }
    },
  };
}

/** Compare route membership separately from availability publications. */
export function navigationRouteKeys(snapshot: {
  routes: readonly { key: string }[];
}) {
  return snapshot.routes.map(route => route.key).join('|');
}
