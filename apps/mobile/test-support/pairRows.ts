/** Rows that use every value of both lists, without their full product. For two
 * lists that separate code reads, such as models and storage rules. The shorter
 * list shifts on each pass, so it does not stay in step with an inner product. */
export const pairRows = <A, B>(first: readonly A[], second: readonly B[]) => {
  const at = <T>(list: readonly T[], row: number) =>
    list[(row + Math.floor(row / list.length)) % list.length]!;
  return Array.from(
    { length: Math.max(first.length, second.length) },
    (_, row) => [at(first, row), at(second, row)] as const,
  );
};
