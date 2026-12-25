import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import { compactRows, dailyColumns } from './packedRows';
import { isObject } from './taskHistory';

/** Narrow output can reuse exact row packing on non-measurement topics too.
 * All values stay in their source and row order. Optional fields remain
 * ordinary objects when the rows do not share one schema. */
function narrowTopicRows(value: Record<string, unknown>) {
  if (value.topic === 'medications') {
    const { medications, doseHistory } = value;
    return {
      ...value,
      ...(Array.isArray(medications)
        ? { medications: compactRows(medications) }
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
  if (
    value.topic === 'symptoms' &&
    isObject(value.symptoms) &&
    Array.isArray(value.symptoms.latest)
  )
    return {
      ...value,
      symptoms: {
        ...value.symptoms,
        latest: compactRows(value.symptoms.latest),
      },
    };
  if (value.topic === 'sleep' && Array.isArray(value.sleep))
    return { ...value, sleep: compactRows(value.sleep) };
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
    [
      'period',
      'dataAvailableThrough',
      'calendarDays',
      'partialDates',
      'limitations',
    ].flatMap(key => {
      const first = contexts[0]!;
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
