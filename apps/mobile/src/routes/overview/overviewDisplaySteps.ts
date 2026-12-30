import { bindOverviewComparisonSource } from './overviewComparisonSource';
import {
  captureObservationMember,
  combineObservationMembers,
  overviewObservationMemberSql,
  setObservationMembers,
} from '../../healthEvidence/overviewObservationMembers';
import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from '../../healthEvidence/healthContext/calendarSql';
import { healthObservationIntervals } from '../../healthEvidence/healthContext/healthContextCoveringIndexes';
import { stepRowsByEnd } from '../../healthEvidence/healthContext/stepEndIndex';
import { quantitySensorSourceSql } from '../../healthEvidence/healthContext/quantitySensorSourceSql';
import type { OverviewStepReadPlan } from './overviewStepReadPlan';
import {
  selectDisplayStepPackets,
  type DisplayStepPacket,
} from './overviewStepPackets';
import { projectOverviewMetric } from './metricProjection';
import { overviewSameTimeSteps } from './overviewSameTimeSteps';
import { t } from '../../i18n';
import {
  overviewStepPacketEndField as endedAt,
  overviewStepPacketEvidence,
  overviewStepPacketStart as start,
} from './overviewStepPacketSql';

// SQLite lower() folds ASCII only. Enumerate the existing predicate's full
// equivalent raw-concept set for the existing covering index prefix.
const acceptedStepConcepts = JSON.stringify(
  [...'step_count'].reduce(
    (items, c) =>
      c === c.toUpperCase()
        ? items.map(item => item + c)
        : items.flatMap(item => [item + c, item + c.toUpperCase()]),
    [''],
  ),
);

/** Local-only daily steps: include disjoint packets across sources without
 * assigning unknown portions of overlapping packets to another hour/day.
 * Overlapping packets from several sources (for example an iPhone and an
 * Apple Watch) are resolved by `selectDisplayStepPackets`, which keeps the
 * preferred source for each overlapping interval and never sums both. */
export async function projectOverviewDisplaySteps(
  tx: SqlExecutor,
  report: OverviewStepReadPlan,
) {
  const originals = report.quantities.filter(
    item => item.concept === 'step_count' && item.unit === 'count',
  );
  if (!report.days.length) return null;
  const end = `CASE WHEN typeof(${endedAt}) = 'text'
    THEN ${localQueryTimestampKeyExpression(endedAt)} ELSE ${start} END`;
  // SQLite checks conditions in their written order. The start and end are in
  // the index, so a packet of the drawn days is ruled out without its row.
  const byEnd = await stepRowsByEnd(tx);
  const priorSource = byEnd ?? (await healthObservationIntervals(tx));
  // Match the existing partial index predicate verbatim; the Steps equality
  // still excludes every other activity concept.
  const result = await tx.execute(
    `SELECT * FROM (
      WITH days(date, from_key, to_key) AS (${healthContextCalendarSql}),
      bounds AS (SELECT min(from_key) AS lower, max(to_key) AS upper FROM days),
      candidates AS MATERIALIZED (
      SELECT r.id, ${start} AS from_at, ${end} AS to_at,
        ${quantitySensorSourceSql} AS sensor,
        json_extract(r.payload_json, '$.provenance.source.sourceName') AS name,
        json_extract(r.payload_json, '$.value.amount') AS amount,
        r.effective_at AS at, ${overviewObservationMemberSql} AS source_member
      FROM health_observations r
      WHERE ${start} >= (SELECT lower FROM bounds)
        AND ${start} < (SELECT upper FROM bounds)
        AND ${overviewStepPacketEvidence}
      ),
      prior_overlap AS MATERIALIZED (
      SELECT max(${localQueryTimestampKeyExpression(endedAt)}) AS latest_end
      FROM ${priorSource}
      WHERE ${start} < (SELECT lower FROM bounds)
        AND ${localQueryTimestampKeyExpression(endedAt)} > (SELECT lower FROM bounds)
        AND ${
          byEnd
            ? "lower(json_extract(r.payload_json, '$.concept')) = 'step_count'"
            : "json_extract(r.payload_json, '$.concept') IN (SELECT value FROM json_each(?))"
        }
        AND ${currentEvidenceCondition('health_observation')}
        AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_extract(r.payload_json, '$.value.unit') = 'count'
      )
      SELECT days.date, days.from_key, days.to_key, c.*
      FROM candidates c JOIN days
        ON c.from_at < days.to_key AND (c.from_at >= days.from_key OR c.to_at > days.from_key)
      UNION ALL
      SELECT days.date, days.from_key, days.to_key, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
      FROM days JOIN prior_overlap p ON p.latest_end > days.from_key
    )`,
    [
      healthContextCalendarParameter(report.days),
      ...(byEnd ? [] : [acceptedStepConcepts]),
    ],
  );
  const byDate = new Map<
    string,
    {
      packets: Array<DisplayStepPacket & { at: string; name: string }>;
      uncertain: boolean;
    }
  >();
  for (const row of result.rows) {
    if (typeof row.date !== 'string') throw new Error('Invalid step day.');
    const group = byDate.get(row.date) ?? { packets: [], uncertain: false };
    byDate.set(row.date, group);
    if (
      typeof row.id !== 'string' ||
      typeof row.from_at !== 'string' ||
      typeof row.to_at !== 'string' ||
      typeof row.from_key !== 'string' ||
      typeof row.to_key !== 'string' ||
      typeof row.at !== 'string' ||
      row.from_at < row.from_key ||
      row.to_at > row.to_key ||
      // Reject unusable packets here so the packet selector's `partial` flag
      // only reports overlap resolution, not unknown data.
      !row.from_at ||
      row.to_at < row.from_at ||
      typeof row.amount !== 'number' ||
      !Number.isSafeInteger(row.amount) ||
      row.amount < 0
    ) {
      group.uncertain = true;
      continue;
    }
    const packet = {
      id: row.id,
      from: row.from_at,
      to: row.to_at,
      count: row.amount,
      at: row.at,
      source: typeof row.sensor === 'string' ? row.sensor : '',
      name:
        typeof row.name === 'string' && row.name.trim()
          ? row.name
          : t('overview.sourceUnknown'),
    };
    group.packets.push(captureObservationMember(packet, row.source_member));
  }
  const names = new Set<string>();
  const sensors = new Set<string>();
  const preferred = originals.map(item => item.source);
  // `unknown` days hold step evidence that cannot be assigned to the day
  // (invalid rows, packets crossing the day boundary, or a packet carried in
  // from before the window). `deduplicated` days only dropped packets that
  // overlapped a kept packet. Both stay marked partial on the chart, but only
  // unknown days are withheld from the 7-day comparison: a deduplicated total
  // never counts overlapping packets twice, so it is a valid daily value even
  // when an iPhone and an Apple Watch recorded the same walk.
  const unknown = new Set<string>();
  const deduplicated = new Set<string>();
  const days = [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([date, group]) => {
      const { packets, partial } = selectDisplayStepPackets(
        group.packets,
        preferred,
      );
      if (group.uncertain) unknown.add(date);
      else if (partial) deduplicated.add(date);
      if (!packets.length) return [];
      for (const packet of packets) {
        names.add(packet.name);
        sensors.add(packet.source);
      }
      const amounts = packets.map(packet => packet.count);
      const sum = amounts.reduce((total, value) => total + value, 0);
      if (!Number.isSafeInteger(sum)) throw new Error('Invalid step total.');
      return [
        setObservationMembers(
          {
            date,
            minimum: Math.min(...amounts),
            maximum: Math.max(...amounts),
            samples: amounts.length,
            mean: sum / amounts.length,
            sum,
            latest: packets.at(-1)!.count,
            firstAt: packets[0]!.at,
            lastAt: packets.at(-1)!.at,
          },
          combineObservationMembers(packets),
        ),
      ];
    });
  const source = [...names].sort().join(', ') || t('overview.sourceUnknown');
  const project = (series: typeof days) =>
    projectOverviewMetric(
      {
        ...report,
        sleep: [],
        quantities: [
          { concept: 'step_count', unit: 'count', source, days: series },
        ],
      },
      'steps',
      source,
    );
  const resultProjection = project(days);
  if (!resultProjection)
    return unknown.size ? ('partial-empty' as const) : null;
  // Unknown days become gaps, which lowers the shown coverage instead of
  // hiding the whole comparison. A packet without a sensor identity cannot
  // take part in per-source overlap preference, so it still withholds it.
  const comparison = sensors.has('')
    ? null
    : unknown.size
      ? (project(days.filter(day => !unknown.has(day.date)))?.comparison ??
        null)
      : resultProjection.comparison;
  const sameTimeSteps = overviewSameTimeSteps(report, byDate, preferred);
  return bindOverviewComparisonSource(tx, {
    ...resultProjection,
    ...(sameTimeSteps ? { sameTimeSteps } : {}),
    days: resultProjection.days.map(day =>
      unknown.has(day.date) || deduplicated.has(day.date)
        ? { ...day, partial: true }
        : day,
    ),
    comparison,
  });
}
