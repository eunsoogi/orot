import {
  STORAGE_TABLES,
  type RecordKind,
  type SqlExecutor,
} from '@orot/storage';
import {
  candidateScopeCondition,
  evidenceQueryTerms,
  MEDICAL_DOCUMENT_SPAN_CONDITION,
} from './evidenceCandidateScope';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import { medicalDocumentAdmission } from './medicalDocumentMatch';
import { defaultObservationEvidence } from './defaultObservationEvidence';
import { usableSourceEvidence } from './usableSourceEvidence';
import { dependencyIds } from './unloadedSources';
import { doseMedicationLink } from './doseMedicationLink';
import {
  rankedPersonalKinds,
  positiveObservationScore,
  prunesZeroScore,
  personalScopeScalars,
  type PersonalCandidateMaterial,
} from './scopedPersonalCandidateReceipt';
import { personalDocumentRules } from './scopedPersonalDocumentRules';
import {
  scopedPersonalPrivacyRules,
  cacheRemovalPredicates,
} from './scopedPersonalPrivacyRules';
import { unloadedPersonalSourceRules } from './scopedPersonalAliasRules';
import { personalManualHistoryRules } from './scopedPersonalManualRules';
import {
  scopedRowPredicate,
  composeScopedMutationRules,
  bindScopedSqlParameters,
  type ScopedRowPredicate,
} from './healthContext/scopedMutationSql';
import { scopedRecordMarkerPredicates } from './healthContext/scopedRecordMarkerPredicates';
import {
  scopedStockAdditionalMutationRules,
  scopedIndependentConversationMetadataTables,
} from './healthContext/scopedStockAdditionalMutationRules';
import { scopedIndependentRagIndexTables } from '../storage/scopedRagIndexRules';

function candidatePredicate(
  kind: RecordKind,
  query: string,
  scope?: EvidenceCandidateScope,
  pruned = false,
) {
  const options = { includeDateUnknown: kind === 'evidence_span' };
  const selected = candidateScopeCondition(kind, scope, options);
  const browse =
    scope?.selection === 'medical_documents' && scope.documentBrowse;
  const terms =
    kind === 'health_observation' && pruned ? evidenceQueryTerms(query) : [];
  const admission =
    kind === 'evidence_span' && !browse
      ? medicalDocumentAdmission(query, evidenceQueryTerms(query))
      : undefined;
  return scopedRowPredicate({
    table: STORAGE_TABLES[kind].table,
    recordKind: kind,
    parameters: personalScopeScalars([
      ...selected.parameters,
      ...(admission?.parameters ?? []),
      ...terms,
    ]),
    query(source, includeCurrent) {
      const filter = candidateScopeCondition(kind, scope, {
        ...options,
        includeCurrent,
      });
      return `SELECT 1 FROM ${source} r WHERE ${filter.sql}${admission ? ` AND (${admission.sql} OR NOT ${MEDICAL_DOCUMENT_SPAN_CONDITION})` : ''}${terms.length ? ` AND (${positiveObservationScore(terms)})` : ''}`;
    },
  });
}

function dependencyPredicates(material: PersonalCandidateMaterial) {
  const { candidates, dependencies } = material.selection;
  const ids = dependencyIds(candidates);
  const medications = candidates.flatMap(entry => {
    const link = doseMedicationLink(entry);
    return link ? [link] : [];
  });
  return (Object.keys(STORAGE_TABLES) as RecordKind[]).flatMap(kind => {
    const named = [
      ...new Set([
        ...ids,
        ...medications.filter(link => link.kind === kind).map(link => link.id),
        ...dependencies
          .filter(entry => entry.kind === kind)
          .map(entry => entry.record.id),
      ]),
    ];
    if (!named.length) return [];
    return [
      scopedRowPredicate({
        table: STORAGE_TABLES[kind].table,
        recordKind: kind,
        markerVisibility: 'source',
        parameters: [JSON.stringify(named)],
        query: (source, current) =>
          `SELECT 1 FROM ${source} r WHERE r.id IN (SELECT value FROM json_each(?))
        ${current ? usableSourceEvidence(kind) : defaultObservationEvidence(kind)}`,
      }),
    ];
  });
}

function transcriptFamily(scope?: EvidenceCandidateScope): ScopedRowPredicate {
  const selected = candidateScopeCondition('transcript_segment', scope, {
    includeCurrent: false,
  });
  const potential = (alias: string, bind: (index: number) => string) => {
    const condition = candidateScopeCondition('transcript_segment', scope, {
      includeCurrent: false,
    });
    const sql = bindScopedSqlParameters(condition.sql, bind);
    return `EXISTS (SELECT 1 FROM main.transcript_segments r WHERE
      json_extract(r.payload_json,'$.transcriptId')=json_extract(${alias}.payload_json,'$.transcriptId') AND (${sql}))`;
  };
  return {
    table: 'transcript_segments',
    parameters: personalScopeScalars(selected.parameters),
    matches: potential,
    potential,
    updates: (old, next, bind) => `(${old}.id IS NOT ${next}.id OR
      json_extract(${old}.payload_json,'$.transcriptId') IS NOT json_extract(${next}.payload_json,'$.transcriptId') OR
      json_extract(${old}.payload_json,'$.revision') IS NOT json_extract(${next}.payload_json,'$.revision')) AND ((${potential(old, bind)}) OR (${potential(next, bind)}))`,
  };
}

/** Only actual stock raw source kinds and exact named parent dependencies.
 * The nonsemantic RAG cache is independently audited but removal fences are
 * part of the source scope. Other unknown tables cannot grant freshness. */
export async function personalCandidateRules(
  tx: SqlExecutor,
  query: string,
  scope: EvidenceCandidateScope | undefined,
  material: PersonalCandidateMaterial,
) {
  const kinds = rankedPersonalKinds(scope);
  const pruned =
    kinds.includes('health_observation') &&
    (await prunesZeroScore(tx, query, scope));
  const candidates = kinds.map(kind =>
    candidatePredicate(kind, query, scope, pruned),
  );
  const dependencies = dependencyPredicates(material);
  const derived = material.selection.dependencies
    .filter(
      entry =>
        entry.kind === 'medication_assertion' &&
        entry.record.provenance.origin === 'derived',
    )
    .map(entry => entry.record.id);
  const staleness = derived.length
    ? [
        scopedRowPredicate({
          table: STORAGE_TABLES.medication_assertion.table,
          recordKind: 'medication_assertion',
          markerVisibility: 'staleness-only',
          parameters: [JSON.stringify(derived)],
          query: source =>
            `SELECT 1 FROM ${source} r WHERE r.id IN (SELECT value FROM json_each(?))`,
        }),
      ]
    : [];
  const rows = [
    ...candidates,
    ...dependencies,
    ...staleness,
    ...unloadedPersonalSourceRules(material),
    ...personalDocumentRules(query, scope),
  ];
  const relevant = composeScopedMutationRules([
    ...rows,
    ...scopedRecordMarkerPredicates(rows),
    ...(kinds.includes('transcript_segment') ? [transcriptFamily(scope)] : []),
    ...personalManualHistoryRules(query, scope),
    ...cacheRemovalPredicates(material),
    ...scopedPersonalPrivacyRules(material, scope),
  ]);
  const additional = await scopedStockAdditionalMutationRules(
    tx,
    relevant,
    [
      ...scopedIndependentConversationMetadataTables,
      'conversation_tool_removed_calls',
      ...scopedIndependentRagIndexTables,
      ...(scope?.selection === 'health_overview'
        ? ['agent_memory_records']
        : []),
      'typed_deletion_write_context',
      'health_quantity_days',
      'health_quantity_day_totals',
      'health_quantity_day_heart',
      'meal_entries',
      'meal_photos',
      'legacy_symptom_deleted',
      ...Object.values(STORAGE_TABLES).map(value => value.table),
    ],
    true,
  );
  return additional ? [...relevant, ...additional] : undefined;
}
