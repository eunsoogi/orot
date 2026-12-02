export type DisplayStepPacket = {
  id: string;
  source: string;
  from: string;
  to: string;
  count: number;
};

/** A packet represents its recorded count over the entire interval.
 * Neither divide an overlapping packet by time nor count it twice.
 * Existing source preference resolves conflicts only; disjoint packets
 * from every source are eligible. Keep partial evidence explicit.
 */
export function selectDisplayStepPackets<T extends DisplayStepPacket>(
  input: readonly T[],
  preferred: readonly string[],
) {
  const ranks = new Map(preferred.map((source, index) => [source, index]));
  const sorted = input
    .filter(
      (item) =>
        item.from && item.to >= item.from && Number.isSafeInteger(item.count) && item.count >= 0,
    )
    .sort(
      (a, b) =>
        (ranks.get(a.source) ?? ranks.size) - (ranks.get(b.source) ?? ranks.size) ||
        a.source.localeCompare(b.source) ||
        (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) ||
        (a.to < b.to ? -1 : a.to > b.to ? 1 : 0) ||
        a.id.localeCompare(b.id),
    );
  const byStart: T[] = [];
  const seen = new Set<string>();
  let partial = sorted.length !== input.length;
  for (const item of sorted) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    let low = 0;
    let high = byStart.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (byStart[middle]!.from < item.from) low = middle + 1;
      else high = middle;
    }
    const overlaps = (other: DisplayStepPacket | undefined) =>
      other && (other.from === item.from || (other.from < item.to && item.from < other.to));
    if (overlaps(byStart[low - 1]) || overlaps(byStart[low])) {
      partial = true;
      continue;
    }
    byStart.splice(low, 0, item);
  }
  return { packets: byStart, partial };
}
