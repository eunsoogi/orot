import {
  STORAGE_TABLES,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import {
  MEDICAL_DOCUMENT_SPAN_CONDITION,
  currentEvidenceCondition,
} from './evidenceCandidateScope';
import type { HealthContextWindow } from './healthContext/types';
import { recentHealthContextWindow } from './healthContext/window';

/**
 * Earliest time an imported medical document belongs to the user's history:
 * its user-confirmed exam date, or, without one, when it was imported (the
 * same availability rule as a medication registration). Only current
 * excerpts imported by the cutoff count. Returns null without documents.
 */
export async function readMedicalDocumentAvailableFrom(
  executor: SqlExecutor,
  endAt: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const occurrence = 'coalesce(r.effective_at, r.ingested_at)';
  const key = localQueryTimestampKeyExpression(occurrence);
  const cutoff = localQueryTimestampKey(endAt);
  const result = await executor.execute(
    `SELECT ${occurrence} AS occurred FROM ${STORAGE_TABLES.evidence_span.table} r
     WHERE ${MEDICAL_DOCUMENT_SPAN_CONDITION}
       AND ${currentEvidenceCondition('evidence_span')}
       AND ${localQueryTimestampKeyExpression('r.ingested_at')} <= ?
       AND ${key} <= ?
     ORDER BY ${key} LIMIT 1`,
    [cutoff, cutoff],
  );
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const first = result.rows[0]?.occurred;
  return typeof first === 'string' ? first : null;
}

/**
 * Widens an "all available history" summary period so it also covers
 * imported documents: a document-only history gets a period, and documents
 * older than the first health record stay inside it.
 */
export function includeMedicalDocumentHistory(
  window: HealthContextWindow | null,
  documentsFrom: string | null,
  endAt: string,
  timeZone: string,
): HealthContextWindow | null {
  if (!documentsFrom) return window;
  const from = Date.parse(documentsFrom);
  if (!Number.isFinite(from)) return window;
  if (window && Date.parse(window.fromInclusive) <= from) return window;
  const fromInclusive =
    from < Date.parse(endAt)
      ? new Date(from).toISOString()
      : recentHealthContextWindow(1, endAt, timeZone).fromInclusive;
  return window
    ? { ...window, fromInclusive }
    : {
        fromInclusive,
        toExclusive: endAt,
        timeZone,
        dataAvailableThrough: endAt,
      };
}
