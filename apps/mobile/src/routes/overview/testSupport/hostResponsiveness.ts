import { act } from '@testing-library/react-native';

/** Host-only responsiveness sample for a synthetic write workload. It runs on
 * Node in jest, so it shows relative JS work between revisions, not device
 * frame timing or native SQLCipher contention.
 *
 * - Event loop lag: a 1 ms timer records how late each tick fires; maximum
 *   and summed lateness approximate how long JS was blocked.
 * - UI settle: each write runs inside act(), so its duration includes every
 *   React commit and read the write triggers before the screen is stable. */
export async function measureWritesResponsiveness(
  count: number,
  write: (index: number) => Promise<void>,
) {
  const lateness: number[] = [];
  let stopped = false;
  let last = performance.now();
  const tick = () => {
    if (stopped) return;
    const now = performance.now();
    lateness.push(Math.max(0, now - last - 1));
    last = now;
    setTimeout(tick, 1);
  };
  setTimeout(tick, 1);
  const settle: number[] = [];
  const started = performance.now();
  for (let index = 0; index < count; index++) {
    const before = performance.now();
    await act(async () => {
      await write(index);
    });
    settle.push(performance.now() - before);
  }
  const totalMs = performance.now() - started;
  stopped = true;
  // Close the last interval too, so a workload shorter than one timer tick
  // still yields a sample of how long JS was busy.
  lateness.push(Math.max(0, performance.now() - last - 1));
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    totalMs: round(totalMs),
    lagSamples: lateness.length,
    lagMaxMs: round(Math.max(0, ...lateness)),
    lagSumMs: round(sum(lateness)),
    settleMaxMs: round(Math.max(0, ...settle)),
    settleSumMs: round(sum(settle)),
  };
}
