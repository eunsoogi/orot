/** Waits out a background or lock, and repeats only a step that one of them
 * broke. `settled` names the results that count as finished; without it any
 * resolved value does. */
export type InterruptibleRun = <T>(
  task: () => Promise<T>,
  settled?: (value: T) => boolean,
) => Promise<T>;

export const runOnce: InterruptibleRun = task => task();
