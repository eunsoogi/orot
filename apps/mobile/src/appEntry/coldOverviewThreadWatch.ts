const beatMs = 16;
/** A shorter pause is one long frame at most, not something that a read waits for. */
const pauseMs = 50;
/** The native record keeps 256 marks; pauses may not push out the others. */
const limit = 40;

/** Tell when JavaScript could answer nothing: a timer due in 16 ms came late.
 * A read that ends in such a pause seems slow although storage was done. */
export function watchJavaScriptThread(
  paused: (from: number, to: number) => void,
  watching: () => boolean,
  now = () => performance.now(),
) {
  let count = 0;
  const beat = () => {
    const due = now() + beatMs;
    setTimeout(() => {
      if (!watching()) return;
      const at = now();
      if (at - due > pauseMs) {
        paused(due, at);
        count += 1;
      }
      if (count < limit) beat();
    }, beatMs);
  };
  beat();
}
