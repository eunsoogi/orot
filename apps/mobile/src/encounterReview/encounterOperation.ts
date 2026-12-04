/** One saved-recording operation. Only its caller, the owner or a real data
 * change ends it. Lock notifications, app phase and native protection
 * generations take no part; a real OS read failure surfaces from the read. */
export function watchEncounterOperation(
  signal: AbortSignal,
  ownerCurrent: () => boolean,
) {
  if (signal.aborted) return undefined;
  const controller = new AbortController();
  const dispose = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    signal.removeEventListener('abort', dispose);
  };
  signal.addEventListener('abort', dispose, { once: true });
  const current = () => {
    try {
      return (
        !controller.signal.aborted && !signal.aborted && ownerCurrent() === true
      );
    } catch {
      return false;
    }
  };
  return {
    signal: controller.signal,
    dispose,
    async recheck(latest: () => boolean) {
      // Keep the asynchronous boundary so a committing writer settles first.
      await null;
      return latest() && current();
    },
    async confirm() {
      await null;
      if (current()) return true;
      dispose();
      return false;
    },
  };
}

export type EncounterOperation = NonNullable<
  ReturnType<typeof watchEncounterOperation>
>;

type GuardedOperation = (
  signal: AbortSignal,
  confirm: () => Promise<boolean>,
) => Promise<import('./controller').ReviewResult>;

/** Run one selected review under its caller signal and selection only. */
export async function runEncounterOperation(
  signal: AbortSignal,
  selectionCurrent: () => boolean,
  run: GuardedOperation,
) {
  const operation = watchEncounterOperation(signal, selectionCurrent);
  if (!operation) return { status: 'cancelled' as const };
  try {
    if (!(await operation.confirm()))
      return { status: signal.aborted ? 'cancelled' : 'unavailable' } as const;
    return await run(operation.signal, operation.confirm);
  } finally {
    operation.dispose();
  }
}
