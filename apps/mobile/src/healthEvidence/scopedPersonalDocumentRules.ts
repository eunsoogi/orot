import { STORAGE_TABLES } from '@orot/storage';
import {
  candidateScopeCondition,
  currentEvidenceCondition,
  evidenceQueryTerms,
  MEDICAL_DOCUMENT_SPAN_CONDITION,
  type EvidenceCandidateScope,
} from './evidenceCandidateScope';
import { documentInPeriod, periodCondition } from './evidencePeriodCondition';
import {
  medicalDocumentAdmission,
  medicalDocumentTitleDependency,
} from './medicalDocumentMatch';
import { usableSourceEvidence } from './usableSourceEvidence';
import {
  scopedRowPredicate,
  bindScopedSqlParameters,
  type ScopedRowPredicate,
  type ScopedSqlPredicate,
} from './healthContext/scopedMutationSql';

function titlePredicate(query: string) {
  const title = medicalDocumentTitleDependency(
    query,
    evidenceQueryTerms(query),
  );
  const row = scopedRowPredicate({
    table: STORAGE_TABLES.source_record.table,
    recordKind: 'source_record',
    markerVisibility: 'source',
    parameters: title.parameters,
    // Only the provider-visible title choice/existence can change another
    // document's admission. Full admitted parents are tracked independently.
    columns: ['id', 'payload_json'],
    query: (source, current) =>
      `SELECT 1 FROM ${source} r WHERE ${title.sql} ${current ? usableSourceEvidence('source_record') : ''}`,
  });
  return {
    ...row,
    updates: (old: string, next: string, bind: (index: number) => string) =>
      `(${old}.id IS NOT ${next}.id OR json_extract(${old}.payload_json,'$.title') IS NOT json_extract(${next}.payload_json,'$.title') OR json_extract(${old}.payload_json,'$.sourceKind') IS NOT json_extract(${next}.payload_json,'$.sourceKind')) AND ((${row.matches(old, bind)}) OR (${row.matches(next, bind)}))`,
  };
}

const medical = (alias: string) =>
  `json_extract(${alias}.payload_json,'$.sourceKind')='medical_document'`;

/** A parent's kind can change whether its excerpt is evaluated by exam
 * calendar date or ordinary instant, independently of the title search. */
function parentKindPredicate(
  scope?: EvidenceCandidateScope,
): ScopedRowPredicate {
  const instant = periodCondition('health_observation', scope ?? {});
  const calendar = scope?.timeRange
    ? documentInPeriod(scope.timeRange, scope.localDays)
    : instant;
  const parameters = [
    ...instant.parameters,
    ...calendar.parameters,
    ...(scope?.sourceIds ? [JSON.stringify(scope.sourceIds)] : []),
  ].map(value => {
    if (typeof value !== 'string')
      throw new Error('Unsupported stock document period.');
    return value;
  });
  const matches: ScopedSqlPredicate = (alias, bind) => {
    const sql = bindScopedSqlParameters(
      `(${instant.sql} OR ${calendar.sql}${scope?.localDays ? '' : ' OR r.effective_at IS NULL'})${scope?.sourceIds ? " AND json_extract(r.payload_json,'$.sourceRecordId') IN (SELECT value FROM json_each(?))" : ''}`,
      bind,
    );
    return `EXISTS (SELECT 1 FROM main.evidence_spans r WHERE json_extract(r.payload_json,'$.sourceRecordId')=${alias}.id AND (${sql}))`;
  };
  return {
    table: STORAGE_TABLES.source_record.table,
    recordKind: 'source_record',
    markerVisibility: 'source',
    parameters,
    matches,
    potential: matches,
    updates: (old, next, bind) =>
      `(${old}.id IS NOT ${next}.id OR (${medical(old)}) IS NOT (${medical(next)})) AND ((${matches(old, bind)}) OR (${matches(next, bind)}))`,
  };
}

/** Stock coverage counts omitted matching documents outside the period and
 * the existence of a matching undated document. Body edits that keep the
 * same cohort do not change either count. */
function coverageRule(
  query: string,
  scope: EvidenceCandidateScope,
): ScopedRowPredicate[] {
  if (!scope.timeRange) return [];
  const admission = medicalDocumentAdmission(query, evidenceQueryTerms(query));
  const inside = documentInPeriod(scope.timeRange, scope.localDays);
  const groups = [
    ...(query.trim()
      ? [
          {
            parameters: [...inside.parameters, ...admission.parameters],
            predicate: `${MEDICAL_DOCUMENT_SPAN_CONDITION} AND r.effective_at IS NOT NULL AND NOT ${inside.sql} AND ${admission.sql}`,
          },
        ]
      : []),
    ...(scope.localDays
      ? [
          (() => {
            const selected = candidateScopeCondition(
              'evidence_span',
              {
                selection: 'medical_documents',
                ...(scope.sourceIds && { sourceIds: scope.sourceIds }),
              },
              { includeCurrent: false },
            );
            const browse =
              scope.selection === 'medical_documents' && scope.documentBrowse;
            return {
              parameters: [
                ...selected.parameters,
                ...(browse ? [] : admission.parameters),
              ],
              predicate: `${selected.sql} AND r.effective_at IS NULL${browse ? '' : ` AND ${admission.sql}`}`,
            };
          })(),
        ]
      : []),
  ];
  return groups.map(group => {
    const parameters = group.parameters.map(value => {
      if (typeof value !== 'string')
        throw new Error('Unsupported stock document coverage.');
      return value;
    });
    const member = scopedRowPredicate({
      table: STORAGE_TABLES.evidence_span.table,
      recordKind: 'evidence_span',
      parameters,
      query: (source, current) =>
        `SELECT 1 FROM ${source} r WHERE ${group.predicate}${current ? ` AND ${currentEvidenceCondition('evidence_span')}` : ''}`,
    });
    return {
      ...member,
      matches: () => '0',
      updates: () => '0',
      membership: [member.matches],
    };
  });
}

export function personalDocumentRules(
  query: string,
  scope?: EvidenceCandidateScope,
): ScopedRowPredicate[] {
  if (scope?.selection === 'health_overview') {
    const matches = (alias: string) => medical(alias);
    return [
      {
        table: STORAGE_TABLES.source_record.table,
        parameters: [],
        matches: () => '0',
        potential: matches,
        membership: [matches],
        updates: () => '0',
      },
    ];
  }
  return [
    titlePredicate(query),
    parentKindPredicate(scope),
    ...(scope ? coverageRule(query, scope) : []),
  ];
}
