import { compareTimestamps } from '@orot/domain';
import { parseRecord, type SqlExecutor, type SqlValue } from '@orot/storage';
import {
  fingerprint,
  stableJson,
} from '../../aiFeatures/integration/evidenceUtils';
import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import type {
  ScopedEvidenceGroup,
  ScopedEvidenceMember,
} from './scopedEvidenceProof';

/** Project the actual physical row and original validated payload. The opaque
 * receipt compares this exact local tuple, so aggregate collisions cannot pass.
 * A missing, malformed or duplicate selected row is no membership proof. */
export async function readScopedObservationMembers(
  tx: SqlExecutor,
  sql: string,
  parameters: readonly SqlValue[],
  signal: AbortSignal,
  key: string,
): Promise<ScopedEvidenceGroup | undefined> {
  const { rows } = await readSelectedEvidenceRows(tx, sql, parameters, signal);
  const members: ScopedEvidenceMember[] = [];
  const ids = new Set<string>();
  try {
    for (const row of rows) {
      const {
        id,
        effective_at: at,
        recorded_at: recorded,
        ingested_at: ingested,
        payload_json: payload,
      } = row;
      if (
        signal.aborted ||
        typeof id !== 'string' ||
        !id ||
        ids.has(id) ||
        typeof at !== 'string' ||
        (recorded !== null && typeof recorded !== 'string') ||
        typeof ingested !== 'string' ||
        typeof payload !== 'string'
      )
        return;
      const record = parseRecord('health_observation', JSON.parse(payload));
      if (record.id !== id || compareTimestamps(record.effectiveAt, at) !== 0)
        return;
      ids.add(id);
      members.push({
        kind: 'health_observation',
        id,
        revision: fingerprint(record),
        projection: [at, recorded, ingested, stableJson(record), payload],
      });
    }
  } catch {
    return;
  }
  return signal.aborted ? undefined : { key, complete: true, members };
}
