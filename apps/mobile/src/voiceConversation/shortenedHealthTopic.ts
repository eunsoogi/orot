type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The rows of a list, or of the table that states the same rows with less
 * text (`compactRows`). `keep` writes the list again in its own form. */
function rowsIn(list: unknown) {
  if (Array.isArray(list))
    return {
      rows: list as readonly unknown[],
      keep: (rows: readonly unknown[]): unknown => rows,
      value: (row: unknown, field: string) =>
        isFields(row) ? row[field] : undefined,
    };
  if (!isFields(list) || !Array.isArray(list.rows)) return;
  const { columns, shared } = list as { columns: string[]; shared: Fields };
  return {
    rows: list.rows as readonly unknown[],
    keep: (rows: readonly unknown[]): unknown => ({ ...list, rows }),
    value: (row: unknown, field: string) =>
      columns.includes(field)
        ? (row as unknown[])[columns.indexOf(field)]
        : shared[field],
  };
}

type Cut = Readonly<{ count: number; keep: (count: number) => Fields }>;

/** Whole kinds of a list, in its order. A kind keeps all of its rows or none. */
function kindsOf(topic: Fields, field: string, name: string): Cut | undefined {
  const list = rowsIn(topic[field]);
  if (!list?.rows.length) return;
  const kinds = [...new Set(list.rows.map(row => list.value(row, name)))];
  return {
    count: kinds.length,
    keep(count) {
      const kept = new Set(kinds.slice(0, count));
      return {
        ...topic,
        [field]: list.keep(
          list.rows.filter(row => kept.has(list.value(row, name))),
        ),
        leftOut: kinds.slice(count),
      };
    },
  };
}

/** Symptom entries have no kinds and stand with the latest first. The totals
 * beside them still count every entry. */
function entriesOf(topic: Fields): Cut | undefined {
  const symptoms = isFields(topic.symptoms) ? topic.symptoms : undefined;
  const list = symptoms && rowsIn(symptoms.latest);
  if (!list?.rows.length) return;
  return {
    count: list.rows.length,
    keep: count => ({
      ...topic,
      symptoms: { ...symptoms, latest: list.keep(list.rows.slice(0, count)) },
      leftOut: { olderEntries: list.rows.length - count },
    }),
  };
}

/** The material of one topic without its last parts, as long as it can be, and
 * with `leftOut` in the words of the material itself. The rest is unchanged.
 * Nothing when no part can be left out, or when that is not enough. */
export function shortenedHealthTopic(
  content: string,
  fits: (content: string) => boolean,
): string | undefined {
  const start = content.indexOf('{');
  if (start < 0) return;
  let topic: unknown;
  try {
    topic = JSON.parse(content.slice(start));
  } catch {
    return;
  }
  if (!isFields(topic)) return;
  const cut =
    kindsOf(topic, 'quantities', 'concept') ??
    kindsOf(topic, 'medications', 'name') ??
    entriesOf(topic);
  let longest: string | undefined;
  // One part more is always longer, so half of the counts can be skipped.
  for (let low = 0, high = cut?.count ?? 0; low < high;) {
    const count = Math.floor((low + high) / 2);
    const shorter = content.slice(0, start) + JSON.stringify(cut!.keep(count));
    if (fits(shorter)) {
      longest = shorter;
      low = count + 1;
    } else high = count;
  }
  return longest;
}
