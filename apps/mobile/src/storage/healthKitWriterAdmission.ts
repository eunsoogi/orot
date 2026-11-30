/** The native driver serializes transaction callbacks, not direct async
 * calls. Keep normal shared work unchanged except during a typed import. */
export function createHealthKitWriterAdmission() {
  let sharedCount = 0;
  let exclusiveActive = false;
  const writers: (() => void)[] = [];
  const parked: (() => void)[] = [];
  const advance = () => {
    if (sharedCount === 0 && !exclusiveActive) writers.shift()?.();
  };
  const completeShared = () => {
    sharedCount--;
    advance();
  };
  const runShared = async <T>(run: () => T | PromiseLike<T>) => {
    try {
      return await run();
    } finally {
      completeShared();
    }
  };

  return {
    shared<T>(run: () => T | PromiseLike<T>): Promise<T> {
      if (exclusiveActive) {
        return new Promise((resolve, reject) => {
          parked.push(() => {
            runShared(run).then(resolve, reject);
          });
        });
      }
      // An ordinary running callback may itself call direct SQL. Do not park
      // it just because a typed writer is waiting for the callback to leave.
      sharedCount++;
      return runShared(run);
    },

    synchronous<T>(run: () => T): T {
      if (exclusiveActive)
        throw new Error(
          'Synchronous database control is unavailable during a protected import.',
        );
      sharedCount++;
      let synchronous = true;
      try {
        const result = run();
        if (
          result &&
          typeof (result as unknown as PromiseLike<unknown>).then === 'function'
        ) {
          // Unclassified calls outside a typed slot preserve their exact return
          // ABI but still prevent a typed slot from overtaking known work.
          synchronous = false;
          Promise.resolve(result).then(completeShared, completeShared);
        }
        return result;
      } finally {
        if (synchronous) completeShared();
      }
    },

    exclusive<T>(run: () => Promise<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        writers.push(() => {
          exclusiveActive = true;
          const finish = () => {
            exclusiveActive = false;
            const ready = parked.splice(0);
            // Register the entire shared batch before it can reenter or a
            // later exclusive writer can take their place.
            sharedCount += ready.length;
            for (const start of ready) start();
            advance();
          };
          Promise.resolve()
            .then(run)
            .then(
              value => {
                finish();
                resolve(value);
              },
              error => {
                finish();
                reject(error);
              },
            );
        });
        advance();
      });
    },
  };
}

// Only methods with a known Promise ABI can park; raw/sync/unknown control
// must not enter a different owner's transaction.
export const sharedAsyncSqlMethods = new Set([
  'executeRaw',
  'executeWithHostObjects',
  'executeBatch',
  'loadFile',
  'closeAsync',
  'flushPendingReactiveQueries',
]);
export const synchronousSqlHooks = new Set([
  'updateHook',
  'commitHook',
  'rollbackHook',
]);
