/** Median of the defined values, rounded to a whole number for even counts. */
export function median(values: readonly (number | undefined)[]) {
  const sorted = values
    .filter((value): value is number => typeof value === 'number')
    .sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}
