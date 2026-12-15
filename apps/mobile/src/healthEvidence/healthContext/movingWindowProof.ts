import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression as timeKey,
  type SqlExecutor,
} from '@orot/storage';
import { healthContextSources } from './availableWindow';
import type { HealthContextReport, HealthContextWindow } from './types';

type Generation = Pick<
  HealthContextReport,
  'mutationGeneration' | 'deletionGeneration'
>;

/** A generation alone cannot see an already stored future occurrence.
 * Keep the comparison in SQLite, using the same exact keys as the readers.
 * These are conservative existence probes, never counts or record payloads. */
function proofSql(withCutoff: boolean) {
  const probes: string[] = [];
  for (const [table, kind, occurrence] of healthContextSources) {
    // Registrations enter the catalog by ingestion, not an occurrence.
    if (kind !== 'medication_definition') {
      const at = timeKey(occurrence);
      probes.push(`SELECT 1 FROM ${table} r WHERE ${at} >= ?1 AND ${at} < ?2`);
    }
    if (withCutoff) {
      // An old occurrence can become available now. Unlike occurrence time,
      // the ingestion cutoff includes equality at the new end.
      const ingested = timeKey('r.ingested_at');
      probes.push(
        `SELECT 1 FROM ${table} r WHERE ${ingested} > ?1 AND ${ingested} <= ?2`,
      );
    }
  }
  // Sleep is clipped at the period end. A heart sample crossing that end
  // can also leave the unknown group when its interval finishes.
  const concept = "json_extract(r.payload_json, '$.concept')";
  const end = timeKey("json_extract(r.payload_json, '$.endedAt')");
  probes.push(`SELECT 1 FROM health_observations r
    WHERE ${concept} IN
      ('sleep', 'HKCategoryTypeIdentifierSleepAnalysis', 'heart_rate')
    AND ${timeKey('r.effective_at')} < ?1 AND ${end} > ?1
    AND (${concept} <> 'heart_rate' OR ${end} <= ?2)`);
  // Reject a changed generation before scanning the time bounds. The normal
  // reader must still check the live generation after this statement.
  return `SELECT 1 AS unchanged_period FROM health_context_generation
    WHERE singleton = 1 AND mutations = ?3 AND deletions = ?4
      AND NOT EXISTS (${probes.join(' UNION ALL ')})`;
}

const available = proofSql(true);
const recent = proofSql(false);

export async function unchangedHealthPeriod(
  database: SqlExecutor,
  previous: Generation & { window: HealthContextWindow },
  next: HealthContextWindow,
) {
  // An optional probe failure must not authorize reuse. The ordinary reader
  // remains responsible for surfacing errors on the full requested read.
  try {
    const { rows } = await database.execute(
      next.dataAvailableThrough === undefined ? recent : available,
      [
        localQueryTimestampKey(previous.window.toExclusive),
        localQueryTimestampKey(next.toExclusive),
        previous.mutationGeneration,
        previous.deletionGeneration,
      ],
    );
    return rows.length === 1 && rows[0]!.unchanged_period === 1;
  } catch {
    return false;
  }
}
