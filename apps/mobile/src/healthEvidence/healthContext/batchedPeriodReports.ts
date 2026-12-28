import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import {
  batchedHeartActivityPeriodSql,
  batchedQuantityPeriodSql,
} from './batchedPeriodSql';
import { withHealthContextCalendar } from './calendarReadScope';
import { readHealthContextGeneration } from './generation';
import { rawHealthQuantityTruncated } from './quantityQuery';
import type {
  HealthContextDay,
  HealthContextReport,
  HealthContextWindow,
  HealthQuantityDay,
  HealthQuantitySeries,
  HeartRateActivityGroup,
} from './types';

export type BatchedQuantityPeriodRequest = {
  readonly key: string;
  readonly topic: 'measurements' | 'activity';
  readonly window: HealthContextWindow;
};
type PreparedRequest = BatchedQuantityPeriodRequest & {
  readonly reqId: number;
  readonly days: readonly HealthContextDay[];
  readonly from: string;
  readonly to: string;
  readonly cutoff: string | null;
};
type MutableSeries = {
  concept: string;
  unit: string;
  source: string;
  days: HealthQuantityDay[];
};

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/** Compute exact quantity reports (measurements or activity) for many distinct
 * windows inside one transaction using a fixed number of SQL statements: one
 * generation read, one batched quantity read, and at most one batched heart-rate
 * activity read. Each report matches `readHealthContextReport` for the same snapshot. */
export async function readBatchedQuantityPeriodReports(
  tx: SqlExecutor,
  requests: readonly BatchedQuantityPeriodRequest[],
  generation?: Awaited<ReturnType<typeof readHealthContextGeneration>>,
): Promise<{
  readonly generation: Awaited<ReturnType<typeof readHealthContextGeneration>>;
  readonly reports: ReadonlyMap<string, HealthContextReport>;
}> {
  const currentGeneration =
    generation ?? (await readHealthContextGeneration(tx));
  if (!requests.length)
    return { generation: currentGeneration, reports: new Map() };
  const prepared = await withHealthContextCalendar(undefined, async calendar =>
    requests.map<PreparedRequest>((request, reqId) => {
      const days = calendar.read(request.window);
      return {
        ...request,
        reqId,
        days,
        from: localQueryTimestampKey(days[0]!.fromInclusive),
        to: localQueryTimestampKey(days.at(-1)!.toExclusive),
        cutoff: request.window.dataAvailableThrough
          ? localQueryTimestampKey(request.window.dataAvailableThrough)
          : null,
      };
    }),
  );
  const dayRows = prepared.flatMap(req =>
    req.days.map(day => [
      req.reqId,
      req.topic,
      req.from,
      req.to,
      req.cutoff,
      day.date,
      localQueryTimestampKey(day.fromInclusive),
      localQueryTimestampKey(day.toExclusive),
    ]),
  );
  const quantityResult = await tx.execute(batchedQuantityPeriodSql, [
    JSON.stringify(dayRows),
  ]);
  const seriesByReq = collectSeriesByRequest(quantityResult.rows);
  const heartReqs = prepared.filter(req =>
    [...(seriesByReq.get(req.reqId)?.values() ?? [])].some(
      item => item.concept === 'heart_rate',
    ),
  );
  const heartGroupsByReq = heartReqs.length
    ? await readBatchedHeartGroups(tx, heartReqs)
    : new Map<number, Map<string, HeartRateActivityGroup[]>>();

  const reports = new Map<string, HealthContextReport>();
  for (const req of prepared) {
    const groups = heartGroupsByReq.get(req.reqId);
    const quantities: HealthQuantitySeries[] = [
      ...(seriesByReq.get(req.reqId)?.values() ?? []),
    ].map(item =>
      item.concept !== 'heart_rate'
        ? item
        : {
            ...item,
            days: item.days.map(day => ({
              ...day,
              activityContext:
                groups?.get(
                  JSON.stringify([day.date, item.unit, item.source]),
                ) ?? [],
            })),
          },
    );
    reports.set(req.key, {
      window: req.window,
      days: req.days,
      quantities,
      medications: [],
      sleep: [],
      symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
      limitations: rawHealthQuantityTruncated
        ? ['quantity_sensor_series_limit_reached']
        : [],
      ...currentGeneration,
    });
  }
  return { generation: currentGeneration, reports };
}

function collectSeriesByRequest(rows: readonly Record<string, unknown>[]) {
  const byReq = new Map<number, Map<string, MutableSeries>>();
  for (const row of rows) {
    const reqId = row.req_id;
    if (
      typeof reqId !== 'number' ||
      !['date', 'concept', 'unit', 'sensor', 'first_at', 'last_at'].every(
        k => typeof row[k] === 'string',
      ) ||
      !['samples', 'minimum', 'maximum', 'mean', 'total', 'latest'].every(k =>
        isFiniteNumber(row[k]),
      )
    )
      throw new Error('Health context returned invalid quantity statistics.');
    const reqSeries = byReq.get(reqId) ?? new Map<string, MutableSeries>();
    byReq.set(reqId, reqSeries);
    const seriesKey = `${row.concept}\u0000${row.unit}\u0000${row.sensor}`;
    const entry = reqSeries.get(seriesKey) ?? {
      concept: row.concept as string,
      unit: row.unit as string,
      source: row.sensor as string,
      days: [],
    };
    entry.days.push({
      date: row.date as string,
      samples: row.samples as number,
      minimum: row.minimum as number,
      maximum: row.maximum as number,
      mean: row.mean as number,
      sum: row.total as number,
      latest: row.latest as number,
      firstAt: row.first_at as string,
      lastAt: row.last_at as string,
    });
    reqSeries.set(seriesKey, entry);
  }
  return byReq;
}

async function readBatchedHeartGroups(
  tx: SqlExecutor,
  heartReqs: readonly PreparedRequest[],
) {
  const windowRows = heartReqs.map(r => [r.reqId, r.from, r.to, r.cutoff]);
  const heartDayRows = heartReqs.flatMap(r =>
    r.days.map(d => [
      r.reqId,
      r.from,
      r.to,
      r.cutoff,
      d.date,
      localQueryTimestampKey(d.fromInclusive),
      localQueryTimestampKey(d.toExclusive),
    ]),
  );
  const { rows } = await tx.execute(batchedHeartActivityPeriodSql, [
    JSON.stringify(windowRows),
    JSON.stringify(heartDayRows),
  ]);
  const byReq = new Map<number, Map<string, HeartRateActivityGroup[]>>();
  for (const row of rows) {
    const reqId = row.req_id;
    if (
      typeof reqId !== 'number' ||
      !['date', 'unit', 'sensor'].every(k => typeof row[k] === 'string') ||
      !['unknown', 'workout_overlap', 'no_recorded_workout_overlap'].includes(
        String(row.context),
      ) ||
      !['samples', 'minimum', 'maximum'].every(k => isFiniteNumber(row[k]))
    )
      throw new Error(
        'Health context returned invalid heart activity statistics.',
      );
    const reqGroups =
      byReq.get(reqId) ?? new Map<string, HeartRateActivityGroup[]>();
    byReq.set(reqId, reqGroups);
    const groupKey = JSON.stringify([row.date, row.unit, row.sensor]);
    const items = reqGroups.get(groupKey) ?? [];
    items.push({
      context: row.context as HeartRateActivityGroup['context'],
      samples: row.samples as number,
      minimum: row.minimum as number,
      maximum: row.maximum as number,
    });
    reqGroups.set(groupKey, items);
  }
  return byReq;
}
