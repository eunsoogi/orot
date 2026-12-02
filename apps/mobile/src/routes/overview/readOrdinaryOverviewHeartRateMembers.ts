import { HealthObservationSchema } from '@orot/domain';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { defaultQuantityObservationEvidence } from '../../healthEvidence/defaultObservationEvidence';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { quantitySensorSourceSql } from '../../healthEvidence/healthContext/quantitySensorSourceSql';
import type { HealthContextDay } from '../../healthEvidence/healthContext/types';

/** Match only the owning chart's latest ordinary BPM interval and unit. The
 * pooled display marker is internal, never tool input. Verify every exact row
 * before it can enter the already protected evidence receipt.
 */
export async function readOrdinaryOverviewHeartRateMembers(
  tx: SqlExecutor,
  day: HealthContextDay,
  sensor: string,
  count: number,
  signal: AbortSignal,
) {
  if (
    signal.aborted ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 4096
  )
    return;
  const pooled = sensor === 'ordinary-heart-rate-display';
  const from = localQueryTimestampKey(day.fromInclusive);
  const to = localQueryTimestampKey(day.toExclusive);
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const { rows } = await tx.execute(
    `SELECT r.id, r.effective_at AS stored_at, r.payload_json
      FROM health_observations r WHERE ${at} >= ? AND ${at} < ?
        AND lower(json_extract(r.payload_json, '$.concept')) = 'heart_rate'
        AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
        AND json_extract(r.payload_json, '$.value.unit') = 'count/min'
        ${defaultQuantityObservationEvidence()}
        AND ${currentEvidenceCondition('health_observation')}
        ${pooled ? '' : `AND (${quantitySensorSourceSql}) = ?`}
      ORDER BY r.id LIMIT ?`,
    [from, to, ...(pooled ? [] : [sensor]), count + 1],
  );
  if (signal.aborted || rows.length !== count) return;
  const ids = new Set<string>();
  const linked = new Set<string>();
  return rows.map(row => {
    if (
      typeof row.payload_json !== 'string' ||
      typeof row.stored_at !== 'string'
    )
      throw new Error('Overview BPM source row is malformed.');
    const record = HealthObservationSchema.parse(JSON.parse(row.payload_json));
    const timestamp = localQueryTimestampKey(record.effectiveAt);
    if (
      record.id !== row.id ||
      timestamp !== localQueryTimestampKey(row.stored_at) ||
      timestamp < from ||
      timestamp >= to ||
      record.concept.toLowerCase() !== 'heart_rate' ||
      record.observationKind !== 'measurement' ||
      record.value.kind !== 'quantity' ||
      record.value.unit !== 'count/min'
    )
      throw new Error('Overview BPM source identity disagrees.');
    if (ids.has(record.id)) throw new Error('Duplicate Overview BPM row.');
    ids.add(record.id);
    // An explicit identical HealthKit sample link cannot independently support
    // two contributors. Older records without a link remain exact local rows.
    const origin = record.provenance;
    const sample =
      origin.source?.system === 'healthkit' &&
      origin.sourceRecordIds.length === 1
        ? origin.sourceRecordIds[0]
        : undefined;
    if (sample && linked.has(sample))
      throw new Error('Disputed Overview BPM sample membership.');
    if (sample) linked.add(sample);
    return { kind: 'health_observation' as const, record };
  });
}
