type Facts = Record<string, unknown>;
const object = (value: unknown): value is Facts =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Factor repeated name text without changing order, UTF-16 text, counts,
 * records, or medication selector slots. An array in the name cell means
 * [middle], with the common head and tail only for those marked names. */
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
  if (
    !tail ||
    rows.some(
      row =>
        typeof (Array.isArray(row)
          ? row[index]
          : object(row)
            ? row.name
            : undefined) === 'number',
    )
  )
    return;
  const marked = names.filter(name => name.endsWith(tail));
  const starts = marked.map(name => name.slice(0, -tail.length));
  let head = starts[0]!;
  for (const start of starts) {
    let i = 0;
    while (i < head.length && i < start.length && head[i] === start[i]) i++;
    head = head.slice(0, i);
  }
  if (/[\uD800-\uDBFF]$/u.test(head)) head = head.slice(0, -1);
  if (head.length < 4 || (marked.length - 1) * head.length < 48) head = '';
  const name = (value: unknown) => {
    if (
      typeof value !== 'string' ||
      value.length > 4096 ||
      value.length < head.length + tail.length ||
      !value.startsWith(head) ||
      !value.endsWith(tail)
    )
      return value;
    const middle = value.slice(head.length, -tail.length);
    return /^(0|[1-9][0-9]{0,5})$/u.test(middle) ? Number(middle) : [middle];
  };
  return {
    ...facts,
    ...(head ? { medicationNameHead: head } : {}),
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
