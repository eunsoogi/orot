import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import {
  overviewStepCivilClock,
  stepCivilDayMs,
} from './overviewStepCivilClock';
import {
  overviewStepPacketEndField,
  overviewStepPacketEvidence,
  overviewStepPacketStart,
} from './overviewStepPacketSql';

function firstStepInstant(value: unknown, strict: boolean) {
  if (typeof value !== 'string') return;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant)) return;
  // Fractional input may be finer than a JS clock tick. Strict start and
  // inclusive end must not expose an unfinished packet one tick early.
  const floor = new Date(instant).toISOString();
  return (
    instant +
    Number(
      strict || localQueryTimestampKey(floor) < localQueryTimestampKey(value),
    )
  );
}

/** Read four scalar timestamps only, from the same two owned civil days.
 * Yesterday's boundaries only matter while its local clock can be compared. */
export async function captureOverviewStepsClock(
  tx: SqlExecutor,
  now: Date,
  timeZone: string,
) {
  const milliseconds = now.getTime();
  const civil = overviewStepCivilClock(timeZone, milliseconds);
  const key = (time: number) =>
    localQueryTimestampKey(new Date(time).toISOString());
  const endKey = localQueryTimestampKeyExpression(overviewStepPacketEndField);
  const { rows } = await tx.execute(
    `SELECT * FROM (WITH bounds AS (
      SELECT ? AS cutoff, ? AS day_start, ? AS day_end, ? AS prior_start,
        ? AS prior_cutoff, ? AS allow_prior
    ), packets AS MATERIALIZED (
      SELECT r.effective_at AS start_at, ${overviewStepPacketStart} AS start_key,
             ${overviewStepPacketEndField} AS end_at, ${endKey} AS end_key
      FROM bounds b CROSS JOIN health_observations r
      WHERE ${overviewStepPacketEvidence}
        AND ${overviewStepPacketStart} >= b.prior_start
        AND ${overviewStepPacketStart} < b.day_end
    )
    SELECT
      (SELECT start_at FROM packets WHERE start_key >= b.cutoff
        ORDER BY start_key LIMIT 1) AS start_today,
      (SELECT end_at FROM packets WHERE start_key >= b.day_start
        AND start_key < b.cutoff AND end_key > b.cutoff AND end_key < b.day_end
        ORDER BY end_key LIMIT 1) AS end_today,
      (SELECT start_at FROM packets WHERE b.allow_prior = 1
        AND start_key >= b.prior_cutoff AND start_key < b.day_start
        ORDER BY start_key LIMIT 1) AS start_prior,
      (SELECT end_at FROM packets WHERE b.allow_prior = 1
        AND start_key < b.prior_cutoff AND end_key > b.prior_cutoff AND end_key < b.day_start
        ORDER BY end_key LIMIT 1) AS end_prior
    FROM bounds b)`,
    [
      key(milliseconds),
      key(civil.start),
      key(civil.end),
      key(civil.priorMatches ? civil.prior : civil.start),
      key(milliseconds - stepCivilDayMs),
      Number(civil.priorMatches),
    ],
  );
  const row = rows[0];
  if (!row) return;
  const shiftedStart = firstStepInstant(row.start_prior, true);
  const shiftedEnd = firstStepInstant(row.end_prior, false);
  const edges = [
    civil.transition,
    firstStepInstant(row.start_today, true),
    firstStepInstant(row.end_today, false),
    shiftedStart === undefined ? undefined : shiftedStart + stepCivilDayMs,
    shiftedEnd === undefined ? undefined : shiftedEnd + stepCivilDayMs,
  ].filter(
    (next): next is number =>
      next !== undefined && next > milliseconds && next < civil.end,
  );
  return edges.length ? Math.min(...edges) : undefined;
}
