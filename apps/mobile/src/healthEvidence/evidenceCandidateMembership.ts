import { defaultObservationEvidence } from './defaultObservationEvidence';
import {
  MEDICAL_DOCUMENT_SPAN_CONDITION,
  periodCondition,
} from './evidencePeriodCondition';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import type { RecordKind, SqlValue } from '@orot/storage';

/** Stable row cohort, not authorization: current visibility, staleness and
 * deletion checks are applied by the reader, and separately watched by live proof. */
export function candidateMembershipCondition(
  kind: RecordKind,
  scope?: EvidenceCandidateScope,
  options: {
    /** Keep undated imported-document excerpts inside a period; their chunks are labelled date-unknown. */
    readonly includeDateUnknown?: boolean;
  } = {},
) {
  const clauses: string[] = [];
  const parameters: SqlValue[] = [];
  if (scope?.selection === 'medical_documents') {
    // Recording-derived excerpts share the span table; keep only imported documents.
    clauses.push(
      kind === 'evidence_span' ? MEDICAL_DOCUMENT_SPAN_CONDITION : '0 = 1',
    );
  }
  if (scope?.sourceIds) {
    if (!scope.sourceIds.length) clauses.push('0 = 1');
    else {
      const placeholders = scope.sourceIds.map(() => '?').join(', ');
      const source =
        kind === 'source_record'
          ? 'r.id'
          : kind === 'evidence_span'
            ? "json_extract(r.payload_json, '$.sourceRecordId')"
            : kind === 'transcript_segment'
              ? "json_extract(r.payload_json, '$.recordingSourceId')"
              : "COALESCE(json_extract(r.payload_json, '$.provenance.sourceRecordIds[0]'), r.id)";
      clauses.push(`${source} IN (${placeholders})`);
      parameters.push(...scope.sourceIds);
    }
  }
  if (scope?.timeRange) {
    const period = periodCondition(kind, scope, options.includeDateUnknown);
    clauses.push(period.sql);
    parameters.push(...period.parameters);
  }
  return {
    clauses,
    observation: defaultObservationEvidence(kind),
    parameters,
  };
}
