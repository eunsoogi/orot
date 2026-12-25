import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { materialKey } from '../aiFeatures/integration/materialWords';
import { isObject } from './taskHistory';

/** The selected model sees one exact representation of each day; this does not
 * rewrite source content, revisions, argument receipts or citation validation. */
function dailyColumns(value: unknown, shareTimes = false): unknown {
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
  // Keep every first/last timestamp, omitting only a duplicate column.
  const sameTime =
    shareTimes &&
    !Object.hasOwn(shared, 'lastAt') &&
    rows.every(
      row => typeof row.firstAt === 'string' && row.firstAt === row.lastAt,
    );
  const columns = keys.filter(
    key => !Object.hasOwn(shared, key) && !(sameTime && key === 'lastAt'),
  );
  return {
    shared,
    ...(sameTime ? { sameColumns: { lastAt: 'firstAt' } } : {}),
    columns,
    rows: rows.map(row => columns.map(key => row[key])),
  };
}

function compactRows(rows: unknown): unknown {
  const table = dailyColumns(rows);
  return JSON.stringify(table).length < JSON.stringify(rows).length
    ? table
    : rows;
}

/** Narrow output can reuse exact row packing on non-measurement topics too.
 * All values stay in their source and row order. Optional fields remain
 * ordinary objects when the rows do not share one schema. */
function narrowTopicRows(value: Record<string, unknown>) {
  if (value.topic === 'medications') {
    const { doseHistory } = value;
    const key = materialKey(value, 'medications');
    const medications = value[key];
    return {
      ...value,
      ...(Array.isArray(medications)
        ? { [key]: compactRows(medications) }
        : {}),
      ...(isObject(doseHistory) && Array.isArray(doseHistory.records)
        ? {
            doseHistory: {
              ...doseHistory,
              records: compactRows(doseHistory.records),
            },
          }
        : {}),
    };
  }
  const key = materialKey(value, String(value.topic));
  const facts = value[key];
  if (
    value.topic === 'symptoms' &&
    isObject(facts) &&
    Array.isArray(facts.latest)
  )
    return {
      ...value,
      [key]: { ...facts, latest: compactRows(facts.latest) },
    };
  if (value.topic === 'sleep' && Array.isArray(facts))
    return { ...value, [key]: compactRows(facts) };
  return value;
}

function projectContent(
  content: string,
  narrow: boolean,
  shareTimes: boolean,
): unknown {
  const prefix = 'health_context: ';
  if (!content.startsWith(prefix)) return content;
  try {
    const value: unknown = JSON.parse(content.slice(prefix.length));
    if (
      !isObject(value) ||
      (value.topic !== 'measurements' &&
        value.topic !== 'activity' &&
        (!narrow ||
          (value.topic !== 'medications' &&
            value.topic !== 'symptoms' &&
            value.topic !== 'sleep')))
    )
      return content;
    const projected = {
      health_context: {
        ...(narrow ? narrowTopicRows(value) : value),
        ...(Array.isArray(value.quantities)
          ? {
              quantities: value.quantities.map(series =>
                isObject(series) && Array.isArray(series.days)
                  ? { ...series, days: dailyColumns(series.days, shareTimes) }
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
  narrow = false,
  shareTimes = false,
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
    const content = projectContent(row.content, narrow, shareTimes);
    return content === row.content ? row : { ...row, content };
  });
  return compact.some((row, index) => row !== wire[index]) ? compact : wire;
}

/** Lift only identical metadata shared by all exact canonical topic rows.
 * Each citation retains its own topic and every non-shared field. */
export function shareCanonicalHealthRows(wire: unknown) {
  if (!Array.isArray(wire) || wire.length < 2) return;
  const contexts: Record<string, unknown>[] = [];
  for (const row of wire) {
    if (!isObject(row) || !isObject(row.content)) return;
    const context = row.content.health_context;
    if (!isObject(context)) return;
    contexts.push(context);
  }
  const shared = Object.fromEntries(
    ['period', 'calendarDays', 'partialDates', 'limitations'].flatMap(field => {
      const first = contexts[0]!;
      const key = materialKey(first, field);
      return Object.hasOwn(first, key) &&
        contexts.every(
          context =>
            Object.hasOwn(context, key) &&
            JSON.stringify(context[key]) === JSON.stringify(first[key]),
        )
        ? [[key, first[key]] as const]
        : [];
    }),
  );
  if (!Object.keys(shared).length) return;
  const keys = new Set(Object.keys(shared));
  const evidence = wire.map((row, index) => ({
    ...row,
    content: {
      ...row.content,
      health_context: Object.fromEntries(
        Object.entries(contexts[index]!).filter(([key]) => !keys.has(key)),
      ),
    },
  }));
  return { evidence, shared };
}
