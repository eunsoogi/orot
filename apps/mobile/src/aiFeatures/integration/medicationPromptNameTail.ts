type Facts = Record<string, unknown>;
const object = (value: unknown): value is Facts =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Factor repeated name text without changing order, UTF-16 text, counts,
 * records, or medication selector slots. An array in the name cell means
 * [prefix], and the common tail is appended only to those names. */
export function factorMedicationNameTail(facts: Facts): Facts | undefined {
  const rows = facts.medications;
  if (!Array.isArray(rows) || rows.length < 3 || rows.length > 64) return;
  const columns = facts.medicationFields;
  const index = Array.isArray(columns) ? columns.indexOf('name') : -1;
  const names = rows.flatMap(row => {
    const value = Array.isArray(row)
      ? row[index]
      : object(row)
        ? row.name
        : undefined;
    return typeof value === 'string' && value.length <= 4096 ? [value] : [];
  });
  let tail = '';
  let best = 0;
  const candidates = new Set<string>();
  for (let i = 0; i < names.length; i++) {
    const a = names[i]!;
    for (const b of names.slice(i + 1)) {
      const limit = Math.min(a.length, b.length);
      let n = 0;
      while (n < limit && a[a.length - n - 1] === b[b.length - n - 1]) n++;
      if (n < 24) continue;
      const start = a.length - n;
      const lowSurrogate =
        a.charCodeAt(start) >= 0xdc00 && a.charCodeAt(start) <= 0xdfff;
      const candidate = a.slice(start + Number(lowSurrogate));
      if (candidates.has(candidate)) continue;
      candidates.add(candidate);
      const count = names.filter(name => name.endsWith(candidate)).length;
      const estimatedReduction = (count - 1) * candidate.length;
      if (count >= 3 && estimatedReduction > best) {
        tail = candidate;
        best = estimatedReduction;
      }
    }
  }
  if (!tail) return;
  const name = (value: unknown) =>
    typeof value === 'string' && value.endsWith(tail)
      ? [value.slice(0, -tail.length)]
      : value;
  return {
    ...facts,
    medicationNameTail: tail,
    medications: rows.map(row =>
      Array.isArray(row)
        ? row.map((value, i) => (i === index ? name(value) : value))
        : object(row) && Object.hasOwn(row, 'name')
          ? { ...row, name: name(row.name) }
          : row,
    ),
  };
}
