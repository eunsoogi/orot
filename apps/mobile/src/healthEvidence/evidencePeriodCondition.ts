import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import type { EvidenceLocalDays } from '@orot/agent-runtime';
import type { RecordKind, SqlValue } from '@orot/storage';

/** The period of one read. */
export interface EvidenceCandidatePeriod {
  readonly timeRange?: {
    readonly fromInclusive: string;
    readonly toExclusive: string;
  };
  /** The period's own calendar days. They place records that have a date and no time. */
  readonly localDays?: EvidenceLocalDays;
}

/** True for an excerpt row `r` whose parent source is a user-imported medical document. */
export const MEDICAL_DOCUMENT_SPAN_CONDITION = `EXISTS (SELECT 1 FROM source_records parent
  WHERE parent.id = json_extract(r.payload_json, '$.sourceRecordId')
    AND json_extract(parent.payload_json, '$.sourceKind') = 'medical_document')`;

/** The calendar date a person confirmed for an exam. Its stored timestamp
 * begins with that date in every time zone (see medicalDocumentExamTimestamp). */
const EXAM_DATE = 'substr(r.effective_at, 1, 10)';

/** An imported document inside the period: by its exam date when the period
 * names its days, by the stored instant otherwise. It never holds for a
 * document without a confirmed exam date. */
export function documentInPeriod(
  timeRange: NonNullable<EvidenceCandidatePeriod['timeRange']>,
  localDays: EvidenceLocalDays | undefined,
): { readonly sql: string; readonly parameters: readonly SqlValue[] } {
  return localDays
    ? {
        sql: `(r.effective_at IS NOT NULL AND ${EXAM_DATE} >= ? AND ${EXAM_DATE} <= ?)`,
        parameters: [localDays.first, localDays.last],
      }
    : instantInPeriod(timeRange);
}

function instantInPeriod({
  fromInclusive,
  toExclusive,
}: NonNullable<EvidenceCandidatePeriod['timeRange']>) {
  const from = localQueryTimestampKey(fromInclusive);
  const to = localQueryTimestampKey(toExclusive);
  if (from >= to) throw new RangeError('Evidence time range must advance.');
  const time = localQueryTimestampKeyExpression('r.effective_at');
  return {
    sql: `(r.effective_at IS NOT NULL AND (${time}) >= ? AND (${time}) < ?)`,
    parameters: [from, to],
  };
}

/** Keeps the records of one kind that belong to the period. It runs before
 * ranking, so a record outside the period takes no place in a result page. */
export function periodCondition(
  kind: RecordKind,
  { timeRange, localDays }: EvidenceCandidatePeriod,
  /** Keep undated imported documents; a period that names its days leaves them out. */
  includeDateUnknown = false,
): { readonly sql: string; readonly parameters: readonly SqlValue[] } {
  if (!timeRange) return { sql: '1 = 1', parameters: [] };
  const instant = instantInPeriod(timeRange);
  if (kind !== 'evidence_span') return instant;
  if (localDays) {
    const document = documentInPeriod(timeRange, localDays);
    return {
      sql: `(CASE WHEN ${MEDICAL_DOCUMENT_SPAN_CONDITION} THEN ${document.sql} ELSE ${instant.sql} END)`,
      parameters: [...document.parameters, ...instant.parameters],
    };
  }
  return includeDateUnknown
    ? {
        sql: `((r.effective_at IS NULL AND ${MEDICAL_DOCUMENT_SPAN_CONDITION}) OR ${instant.sql})`,
        parameters: instant.parameters,
      }
    : instant;
}
