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
