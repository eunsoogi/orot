import { pairRows } from './pairRows';

/** The rows of `second` that `pairRows` gives to one value of `first`. For a
 * list inside `describe.each(first)`. */
export const rowsOf = <A, B>(
  first: readonly A[],
  value: A,
  second: readonly B[],
) =>
  pairRows(first, second)
    .filter(([own]) => own === value)
    .map(([, row]) => row);
