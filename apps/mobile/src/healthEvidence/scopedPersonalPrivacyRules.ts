import {
  localEvidenceSearchChunkId,
  personalEvidenceLocalSourceId,
  personalEvidenceRequiresPersistedChunk,
} from '../aiFeatures/integration/evidenceSearchChunkProjection';
import { dependencyIds } from './unloadedSources';
import {
  REMOVED_CHUNKS_TABLE,
  REMOVED_SOURCES_TABLE,
} from '../storage/ragEmbeddingSchemaShape';
import { STORAGE_TABLES } from '@orot/storage';
import type {
  ScopedRowPredicate,
  ScopedSqlPredicate,
} from './healthContext/scopedMutationSql';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import type { PersonalCandidateMaterial } from './scopedPersonalCandidateReceipt';

/** Redaction does not make every outside record or memory body evidence.
 * Remember only actual matching identifier metadata; a fresh raw snapshot
 * independently compares its current matching set, including newly found IDs.
 * No raw text is stored in native TEMP predicates. */
export function scopedPersonalPrivacyRules(
  material: PersonalCandidateMaterial,
  scope?: EvidenceCandidateScope,
): ScopedRowPredicate[] {
  const ids = JSON.stringify(material.redactionIdentifiers);
  const rowId: ScopedSqlPredicate = (alias, bind) =>
    `${alias}.id IN (SELECT value FROM json_each(${bind(0)}))`;
  const byId = (table: string): ScopedRowPredicate => ({
    table,
    parameters: [ids],
    matches: () => '0',
    potential: rowId,
    membership: [rowId],
    updates: (old, next, bind) =>
      `${old}.id IS NOT ${next}.id AND ((${rowId(old, bind)}) OR (${rowId(next, bind)}))`,
  });
  const memory: ScopedSqlPredicate = (alias, bind) =>
    `CASE WHEN json_valid(${alias}.record_json) THEN
      (${rowId(alias, bind)} OR json_extract(${alias}.record_json,'$.id') IN (SELECT value FROM json_each(${bind(0)}))
      OR EXISTS (SELECT 1 FROM json_each(${alias}.record_json,'$.meta.provenance.sourceIds') source
        WHERE source.value IN (SELECT value FROM json_each(${bind(0)}))))
    ELSE NULL END`;
  const memoryRule: ScopedRowPredicate = {
    table: 'agent_memory_records',
    parameters: [ids],
    matches: memory,
    potential: memory,
    updates: (
      old,
      next,
      bind,
    ) => `CASE WHEN json_valid(${old}.record_json) AND json_valid(${next}.record_json) THEN
        (${old}.id IS NOT ${next}.id OR json_extract(${old}.record_json,'$.id') IS NOT json_extract(${next}.record_json,'$.id')
        OR json_extract(${old}.record_json,'$.meta') IS NOT json_extract(${next}.record_json,'$.meta'))
        AND ((${memory(old, bind)}) OR (${memory(next, bind)})) ELSE NULL END`,
  };
  return [
    ...Object.values(STORAGE_TABLES).map(({ table }) => byId(table)),
    byId('manual_history_entries'),
    ...(scope?.selection === 'health_overview' ? [] : [memoryRule]),
  ];
}

export function cacheRemovalPredicates(
  material: PersonalCandidateMaterial,
): ScopedRowPredicate[] {
  const chunks = material.persistedChunks;
  const generated = material.selection.candidates
    .filter(entry => !personalEvidenceRequiresPersistedChunk(entry.kind))
    .map(entry => ({
      sourceKind: 'personal_record' as const,
      sourceId: personalEvidenceLocalSourceId(
        entry.record.id,
        entry.record.provenance.sourceRecordIds,
      ),
      evidenceId: entry.record.id,
    }));
  const manual = material.manualHistorySelection.candidates.map(entry => ({
    sourceKind: 'personal_record' as const,
    sourceId: entry.sourceEntryId,
    evidenceId: entry.sourceEntryId,
  }));
  const sources = [
    ...new Set([
      ...dependencyIds(material.selection.candidates),
      ...material.selection.candidates.map(entry => entry.record.id),
      ...generated.map(entry => entry.sourceId),
      ...manual.map(entry => entry.sourceId),
      ...chunks.flatMap(chunk => [
        chunk.metadata.sourceId,
        ...chunk.metadata.sourceRecordIds,
      ]),
    ]),
  ];
  const rule = (
    table: string,
    column: string,
    ids: readonly string[],
  ): ScopedRowPredicate => {
    const matches = (alias: string, bind: (index: number) => string) =>
      `${alias}.${column} IN (SELECT value FROM json_each(${bind(0)}))`;
    return {
      table,
      parameters: [JSON.stringify(ids)],
      matches,
      potential: matches,
    };
  };
  return [
    rule(REMOVED_CHUNKS_TABLE, 'chunk_id', [
      ...chunks.map(chunk => chunk.id),
      ...[...generated, ...manual].map(entry =>
        localEvidenceSearchChunkId(entry),
      ),
    ]),
    rule(REMOVED_SOURCES_TABLE, 'source_record_id', sources),
  ];
}
