import type { ModelCatalogLifecycle } from '../modelCatalogLifecycle';

export type ModelShutdownDates = readonly (readonly [string, string])[];

/** OpenAI's date-only shutdown value takes effect on the UTC calendar day.
 * A future date still represents an operating model, not an unavailable one. */
export function modelShutdownDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const time = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value)
    ? value
    : undefined;
}

export function shutdownHasTakenEffect(
  date: string | null | undefined,
  now = Date.now(),
): boolean {
  return Boolean(date && Date.parse(date + 'T00:00:00.000Z') <= now);
}

/** Parse provider dates defensively; it is not safe to relabel a broken
 * lifecycle assertion as an unannounced date. Prefer the earliest duplicate. */
export function modelLifecycleDates(rows: readonly unknown[]): {
  readonly dates: ReadonlyMap<string, string>;
  readonly invalid: ReadonlySet<string>;
} {
  const dates = new Map<string, string>();
  const invalid = new Set<string>();
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const [id, raw] = row;
    if (raw === null || raw === undefined) continue;
    const date = modelShutdownDate(raw);
    if (!date) invalid.add(id);
    else {
      const prior = dates.get(id);
      if (!prior || date < prior) dates.set(id, date);
    }
  }
  return { dates, invalid };
}

/** A documented OpenAI date is definitive, unlike a vendor's earliest
 * possible retirement. Either verified source may publish the earlier date. */
export function openAiModelLifecycle(
  dates: readonly (string | null | undefined)[],
): ModelCatalogLifecycle {
  if (dates.some(date => shutdownHasTakenEffect(date))) return 'retired';
  return dates.some(Boolean) ? 'deprecated' : 'active';
}
