/** Waits out a background or lock, and repeats only a step that one of them
 * broke. `settled` names the results that count as finished; without it any
 * resolved value does. A step that must not go on while the app is away asks
 * `interrupted` first and returns an unsettled value to run again later. */
export type InterruptibleRun = <T>(
  task: (interrupted: () => boolean) => Promise<T>,
  settled?: (value: T) => boolean,
) => Promise<T>;

export const runOnce: InterruptibleRun = task => task(() => false);
