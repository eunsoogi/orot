import {
  defaultHealthObservationCountSql,
  defaultObservationEvidence,
} from './defaultObservationEvidence';
import { visitPeriodEvidenceAvailable } from '../storage/visitPeriodEvidencePolicy';
import { STORAGE_TABLES } from '@orot/storage';
import type { RecordKind, SqlDatabase, SqlExecutor } from '@orot/storage';
import type { HealthEvidenceInventory } from './coverage';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import { readSelectedRecordingCandidates } from './selectedRecordingCandidates';
import { readRankedEvidencePage } from './rankedEvidencePages';
export { findEvidenceIdentifiers } from './evidenceIdentifierSearch';
import {
  checkHealthEvidenceAbort,
  decodeHealthEvidenceRecord,
  HEALTH_EVIDENCE_RECORD_KINDS,
} from './localEvidenceQueries';
import type { LocalHealthEvidenceRecord } from './localEvidenceQueries';
import { HEALTH_OVERVIEW_KINDS } from './healthOverviewScope';
import { doseMedicationLink } from './doseMedicationLink';
import { readMedicalDocumentCoverage } from './medicalDocumentCoverage';
import {
  dependencyIds,
  readUnloadedSources,
  type UnloadedSources,
} from './unloadedSources';

export interface LocalEvidenceCandidates {
  /** Catalog describes the whole stored corpus; candidate payloads below are not an enumeration. */
  readonly catalog: HealthEvidenceInventory & {
    readonly totalRecordCount: number;
  };
  readonly candidates: readonly LocalHealthEvidenceRecord[];
  readonly dependencies: readonly LocalHealthEvidenceRecord[];
  /** Absent for readers that do not ask. */
  readonly unloadedSources?: UnloadedSources;
  readonly hasMoreCandidates: boolean;
  /** Reasons imported documents were limited in this read; absent for other readers. */
  readonly documentNotes?: readonly string[];
}

/** Reads forward provenance and typed medication links, never all rows linked back to a source. */
export async function readDependencies(
  executor: SqlExecutor,
  candidates: readonly LocalHealthEvidenceRecord[],
  signal?: AbortSignal,
  /** Collects the sources that are stored but may not be used. */
  withheld?: Set<string>,
): Promise<LocalHealthEvidenceRecord[]> {
  const ids = dependencyIds(candidates);
  const medications = candidates.flatMap(entry => {
    const link = doseMedicationLink(entry);
    return link ? [link] : [];
  });
  const selected = new Set(
    candidates.map(item => `${item.kind}\u0000${item.record.id}`),
  );
  const dependencies: LocalHealthEvidenceRecord[] = [];
  const kinds = HEALTH_EVIDENCE_RECORD_KINDS.map(kind => ({
    kind,
    // Dose links identify a table as well as an ID; ordinary provenance does not.
    ids: [
      ...new Set([
        ...ids,
        ...medications.filter(link => link.kind === kind).map(link => link.id),
      ]),
    ],
  })).filter(group => group.ids.length);
  const admit = async (
    kind: RecordKind,
    rows: Array<Record<string, unknown>>,
  ) => {
    for (const row of rows) {
      checkHealthEvidenceAbort(signal);
      if (!selected.has(`${kind}\u0000${row.id}`)) {
        const entry = decodeHealthEvidenceRecord(kind, row);
        if (await visitPeriodEvidenceAvailable(executor, entry))
          dependencies.push(entry);
        else withheld?.add(entry.record.id);
      }
    }
  };
  const queryFor = (kind: RecordKind, count: number, extraColumns = '') =>
    `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes${extraColumns}
     FROM ${STORAGE_TABLES[kind].table} r
     WHERE r.id IN (${Array.from({ length: count }, () => '?').join(', ')}) ${defaultObservationEvidence(kind)}`;
  // One bounded bridge request for the common small dependency set. Separate
  // indexed branches retain every untyped alias and the exact typed dose kind.
  // The large-input path retains the existing payload transfer bound.
  if (
    kinds.length > 1 &&
    kinds.reduce((size, group) => size + group.ids.length, 0) <= 100
  ) {
    checkHealthEvidenceAbort(signal);
    const branches = kinds.map(({ kind, ids: groupIds }, index) =>
      queryFor(kind, groupIds.length, `, ${index} AS kind_index`),
    );
    const { rows } = await executor.execute(
      `${branches.join(' UNION ALL ')} ORDER BY kind_index, id`,
      kinds.flatMap(group => group.ids),
    );
    checkHealthEvidenceAbort(signal);
    for (const [index, { kind }] of kinds.entries())
      await admit(
        kind,
        rows.filter(row => row.kind_index === index),
      );
    return dependencies;
  }
  for (const { kind, ids: kindIds } of kinds) {
    for (let offset = 0; offset < kindIds.length; offset += 100) {
      checkHealthEvidenceAbort(signal);
      const batch = kindIds.slice(offset, offset + 100);
      const result = await executor.execute(
        queryFor(kind, batch.length),
        batch,
      );
      await admit(kind, result.rows);
    }
  }
  return dependencies;
}

// Use one native statement. Unfiltered kinds keep SQLite's scalar Count path;
// health observations subtract only the fenced Apple-derived namespaces.
const candidateCatalogCountSql =
  'SELECT ' +
  HEALTH_EVIDENCE_RECORD_KINDS.map(kind =>
    kind === 'health_observation'
      ? `(${defaultHealthObservationCountSql()}) AS ${kind}`
      : `(SELECT count(*) AS total FROM ${STORAGE_TABLES[kind].table}) AS ${kind}`,
  ).join(', ') +
  // Imported documents are a subset of source records; count them in the same statement.
  `, (SELECT count(*) FROM ${STORAGE_TABLES.source_record.table}
    WHERE json_extract(payload_json, '$.sourceKind') = 'medical_document') AS medical_document_count`;

/** Searches every stored kind natively, then transfers only a small, diversified candidate window. */
export async function readEvidenceCandidates(
  database: SqlDatabase,
  query: string,
  signal?: AbortSignal,
  scope?: EvidenceCandidateScope,
): Promise<LocalEvidenceCandidates> {
  if (scope?.selection === 'saved_recording_transcript')
    return readSelectedRecordingCandidates(database, query, scope, signal);
  checkHealthEvidenceAbort(signal);
  const candidates: LocalHealthEvidenceRecord[] = [];
  const availableKinds: RecordKind[] = [];
  const truncatedKinds: RecordKind[] = [];
  let totalRecordCount = 0;
  let hasMoreCandidates = false;
  let dependencies: LocalHealthEvidenceRecord[] = [];
  let documentNotes: readonly string[] = [];
  let unloadedSources: UnloadedSources | undefined;
  await database.transaction(async transaction => {
    checkHealthEvidenceAbort(signal);
    const counts = await transaction.execute(candidateCatalogCountSql);
    for (const kind of HEALTH_EVIDENCE_RECORD_KINDS) {
      checkHealthEvidenceAbort(signal);
      const total = counts.rows[0]?.[kind];
      if (
        typeof total !== 'number' ||
        !Number.isSafeInteger(total) ||
        total < 0 ||
        !Number.isSafeInteger(totalRecordCount + total)
      ) {
        throw new Error('The local evidence catalog could not be read.');
      }
      totalRecordCount += total;
      if (total) availableKinds.push(kind);
      // Source documents support selected clinical evidence; they are not themselves a clinical claim.
      if (
        !total ||
        kind === 'source_record' ||
        (scope?.selection === 'health_overview' &&
          !HEALTH_OVERVIEW_KINDS.has(kind)) ||
        (scope?.selection === 'medical_documents' && kind !== 'evidence_span')
      )
        continue;
      const page = await readRankedEvidencePage(
        transaction,
        kind,
        scope?.selection === 'health_overview' ? '' : query,
        {
          limit:
            kind === 'health_observation'
              ? 16
              : kind === 'transcript_segment' ||
                  (scope?.selection === 'medical_documents' &&
                    scope.documentBrowse)
                ? 8
                : 4,
          signal,
          scope,
        },
      );
      for (const entry of page.records)
        if (await visitPeriodEvidenceAvailable(transaction, entry))
          candidates.push(entry);
      hasMoreCandidates ||= page.nextCursor !== null;
      if (page.incomplete) truncatedKinds.push(kind);
    }
    const withheld = new Set<string>();
    dependencies = await readDependencies(
      transaction,
      candidates,
      signal,
      withheld,
    );
    unloadedSources = await readUnloadedSources(
      database,
      transaction,
      candidates,
      dependencies,
      withheld,
    );
    const documentCount = counts.rows[0]?.medical_document_count;
    documentNotes = (
      await readMedicalDocumentCoverage(transaction, {
        query,
        scope,
        documentCount: typeof documentCount === 'number' ? documentCount : 0,
        admitted: candidates,
      })
    ).notes;
  });
  checkHealthEvidenceAbort(signal);
  return {
    catalog: {
      inventoryComplete: truncatedKinds.length === 0,
      totalRecordCount,
      availableKinds,
      queriedKinds: [...HEALTH_EVIDENCE_RECORD_KINDS],
      unsupportedKinds: [],
      truncatedKinds,
    },
    candidates,
    dependencies,
    unloadedSources,
    hasMoreCandidates,
    documentNotes,
  };
}
