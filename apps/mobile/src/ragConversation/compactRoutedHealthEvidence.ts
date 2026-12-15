import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { isObject } from './taskHistory';

/** The selected model sees one exact representation of each day; this does not
 * rewrite source content, revisions, argument receipts or citation validation. */
function dailyColumns(value: unknown): unknown {
  if (!Array.isArray(value) || value.length < 2 || !isObject(value[0]))
    return value;
  const keys = Object.keys(value[0]);
  if (
    !keys.length ||
    value.some(
      row =>
        !isObject(row) ||
        JSON.stringify(Object.keys(row)) !== JSON.stringify(keys),
    )
  )
    return value;
  const rows = value as Array<Record<string, unknown>>;
  const shared = Object.fromEntries(
    keys
      .filter(key =>
        rows.every(
          row => JSON.stringify(row[key]) === JSON.stringify(rows[0]![key]),
        ),
      )
      .map(key => [key, rows[0]![key]]),
  );
  const columns = keys.filter(key => !Object.hasOwn(shared, key));
  return {
    shared,
    columns,
    rows: rows.map(row => columns.map(key => row[key])),
  };
}

function projectContent(content: string): unknown {
  const prefix = 'health_context: ';
  if (!content.startsWith(prefix)) return content;
  try {
    const value: unknown = JSON.parse(content.slice(prefix.length));
    if (
      !isObject(value) ||
      (value.topic !== 'measurements' && value.topic !== 'activity')
    )
      return content;
    const projected = {
      health_context: {
        ...value,
        ...(Array.isArray(value.quantities)
          ? {
              quantities: value.quantities.map(series =>
                isObject(series) && Array.isArray(series.days)
                  ? { ...series, days: dailyColumns(series.days) }
                  : series,
              ),
            }
          : {}),
      },
    };
    return JSON.stringify(projected).length < JSON.stringify(content).length
      ? projected
      : content;
  } catch {
    return content;
  }
}

/** An untrusted record can contain the same text prefix. Only the existing
 * owned registry's exact current item can opt in to the alternate wire. */
export function compactRoutedHealthEvidence(
  wire: unknown,
  evidence: TaskResponderInput['evidence']['items'],
  owns: (item: EvidenceItem) => boolean,
): unknown {
  if (!Array.isArray(wire)) return wire;
  const admitted = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const item of evidence) {
    counts.set(item.evidenceId, (counts.get(item.evidenceId) ?? 0) + 1);
    if (item.sourceKind === 'personal_record' && owns(item))
      admitted.set(item.evidenceId, item.content);
  }
  const compact = wire.map(row => {
    if (
      !isObject(row) ||
      typeof row.evidenceId !== 'string' ||
      typeof row.content !== 'string' ||
      counts.get(row.evidenceId) !== 1 ||
      admitted.get(row.evidenceId) !== row.content
    )
      return row;
    const content = projectContent(row.content);
    return content === row.content ? row : { ...row, content };
  });
  return compact.some((row, index) => row !== wire[index]) ? compact : wire;
}
