declare const process: { env: Record<string, string | undefined> };

/** What the sweep needs to know of a position that ran. */
export interface RanPosition {
  /** The last position with nothing but equal plain reads in between. */
  reach: number;
  /** Everything that the flow asked, got and left behind after the deletion. */
  behaviour: string;
}

/** With OROT_FULL_DELETION_SWEEP=1 every position runs. */
export const fullSweep = () => process.env.OROT_FULL_DELETION_SWEEP === '1';

/** Whether the calls of a flow are compared. The full sweep needs no comparison
 * to run every position. It is only made there with OROT_CHECK_EQUAL_FILES=1, to
 * test the decisions of the shorter one, because it takes time. */
export const comparesCalls = () =>
  !fullSweep() || process.env.OROT_CHECK_EQUAL_FILES === '1';

/** The time limit of a test that sweeps. The full sweep gets more. */
export const timeLimit = (short: number) => (fullSweep() ? 600_000 : short);

/** Runs the positions 1 to `last` of a deletion, except those that are shown to
 * be equal to one that ran.
 *
 * A position is skipped only between two that ran, `first` and `next`, when
 * - every database call from `first` up to `next` is a plain read that returned
 *   the same rows after the deletion as without it, so that the deletion meets
 *   the same stored data, and the app has got the same answers, and
 * - both went on alike in every later call and in what they left. A deletion
 *   also takes time, and another part of the app can go on during it. If the
 *   two differ, the one in the middle runs, and so on until they are alike.
 *
 * The full sweep runs every position. When the calls are compared, it also takes
 * the decisions of the shorter one, and names in `unlike` each position that it
 * would skip wrongly. */
export async function sweepPositions<R extends RanPosition>(
  last: number,
  run: (position: number) => Promise<R>,
  full = fullSweep(),
) {
  const results = new Map<number, R>();
  /** Each skipped position with the one that stands for it. */
  const skipped = new Map<number, number>();
  const at = async (position: number) => {
    const result = results.get(position) ?? (await run(position));
    results.set(position, result);
    return result;
  };
  const between = async (first: number, next: number): Promise<void> => {
    if (next - first < 2) return;
    const [one, other] = [await at(first), await at(next)];
    if (one.reach >= next && one.behaviour === other.behaviour) {
      for (let position = first + 1; position < next; position++)
        skipped.set(position, first);
      return;
    }
    const middle = Math.floor((first + next) / 2);
    await at(middle);
    await between(first, middle);
    await between(middle, next);
  };

  if (full)
    for (let position = 1; position <= last; position++) await at(position);
  for (let position = 1; position <= last;) {
    const next = Math.min((await at(position)).reach, last);
    await at(next);
    await between(position, next);
    position = Math.max(next, position + 1);
  }
  // Each position with the run that shows what its deletion does.
  const covered = Array.from({ length: last }, (_, index) => {
    const position = index + 1;
    const result = results.get(position) ?? results.get(skipped.get(position)!);
    if (!result) throw new Error(`The sweep left out position ${position}.`);
    return result;
  });
  const unlike = [...skipped]
    .filter(
      ([position, first]) =>
        full &&
        results.get(position)!.behaviour !== results.get(first)!.behaviour,
    )
    .map(([position, first]) => `${position} is unlike ${first}`);
  return { results, skipped, covered, unlike };
}
