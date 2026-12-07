import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';

/** A gate a test opens by hand, so a read or generation is observed while it
 * is still in flight. Synthetic control only; it holds no data. */
export function refreshHold() {
  let open: (() => void) | undefined;
  let held: Promise<void> | undefined;
  return {
    /** Hold every later wait until `release`. */
    hold() {
      held = new Promise<void>(resolve => {
        open = resolve;
      });
    },
    release() {
      held = undefined;
      open?.();
    },
    wait: () => held ?? Promise.resolve(),
  };
}

/** Records every committed frame in which a named check fails, so a test can
 * prove a state never rendered even for one frame. Call `check` from a layout
 * effect, which runs after the frame's host tree is committed. */
export function frameProbe(checks: Record<string, () => boolean>) {
  let on = false;
  const failed = new Set<string>();
  return {
    start() {
      on = true;
      failed.clear();
    },
    stop() {
      on = false;
      return [...failed];
    },
    check() {
      if (!on) return;
      for (const [name, holds] of Object.entries(checks))
        if (!holds()) failed.add(name);
    },
  };
}

/** A committed HealthKit deletion that provably touches no shown report: a
 * row far outside every synthetic period, with no summary run or saved
 * report removed. */
export function notifyUnrelatedDeletion() {
  const id = 'synthetic-unrelated-row';
  notifyLocalSourceDeleted('healthkit', new Set([id]), {
    records: new Map([
      [
        id,
        {
          kind: 'health_observation',
          effectiveAt: '2001-01-01T00:00:00.000Z',
          concept: 'synthetic-unrelated',
        },
      ],
    ]),
    summaryIds: new Set(),
    artifactIds: new Set(),
  });
}
