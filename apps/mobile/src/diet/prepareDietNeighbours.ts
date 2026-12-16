/**
 * Neighbours are opportunistic: they queue only after the visible date and its
 * photos have settled. A cancelled run can finish an issued read but cannot
 * publish or start a later neighbour.
 */
export function prepareDietNeighbours(
  dates: readonly string[],
  schedule: (run: () => void) => () => void,
  foreground: (load: (signal: AbortSignal) => Promise<void>) => () => void,
  current: () => boolean,
  prepare: (date: string, signal: AbortSignal) => Promise<void>,
) {
  let retired = false;
  let stop: (() => void) | undefined;
  const cancelSchedule = schedule(() => {
    if (retired || !current()) return;
    stop = foreground(async (signal) => {
      for (const date of dates) {
        if (retired || signal.aborted || !current()) return;
        try {
          await prepare(date, signal);
        } catch {
          // Neither an optional neighbour nor its missing photos is a visible-day error.
        }
      }
    });
  });
  return () => {
    retired = true;
    cancelSchedule();
    stop?.();
  };
}
