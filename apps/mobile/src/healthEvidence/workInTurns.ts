/** How many records one step handles before the screen gets a turn. */
export const recordsPerTurn = 64;

/** Let touches, navigation and Stop run before the next step. */
export const nextTurn = () =>
  new Promise<void>(resolve => setTimeout(resolve, 0));

/** Counts handled records and gives the screen a turn after each full step. */
export function countTurns() {
  let handled = 0;
  return {
    due: () => handled >= recordsPerTurn,
    add(records: number) {
      handled += records;
    },
    async take() {
      handled = 0;
      await nextTurn();
    },
  };
}

/** Handle a long list in short steps. It stops as soon as `current` is false
 * or `work` refuses an item, and then returns false: the caller must drop
 * everything it built. `records` is how many records an item holds. A list
 * that fits one step never waits. */
export async function workInTurns<T>(
  items: Iterable<T>,
  current: () => boolean,
  work: (item: T) => boolean | void,
  records: (item: T) => number = () => 1,
): Promise<boolean> {
  if (!current()) return false;
  const turns = countTurns();
  for (const item of items) {
    if (turns.due()) {
      await turns.take();
      if (!current()) return false;
    }
    if (work(item) === false) return false;
    turns.add(records(item));
  }
  return current();
}
