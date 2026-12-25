import { STORAGE_TABLES, type SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import { currentEvidenceCondition } from './evidenceCandidateScope';
import { readDependencies } from './evidenceCandidates';
import {
  checkHealthEvidenceAbort,
  decodeHealthEvidenceRecord,
  type LocalHealthEvidenceRecord,
} from './localEvidenceQueries';

const kinds = ['health_observation', 'dose_event'] as const;

/** One row a person ticked, pinned to the content that was on screen. */
export interface SelectedHealthRecord {
  readonly kind: (typeof kinds)[number];
  readonly id: string;
  readonly revision: string;
}

export interface SelectedHealthRecordRead {
  /** The chosen rows only, in the order they were chosen. */
  readonly records: readonly LocalHealthEvidenceRecord[];
  /** Source rows and medication names that the chosen rows refer to. */
  readonly dependencies: readonly LocalHealthEvidenceRecord[];
}

/** Reads every chosen row in one transaction. A missing, edited or no longer
 * eligible row refuses the whole read; a smaller set is never returned. The
 * person named these rows, so Apple-derived heart rates pass here under their
 * own concept; default evidence and the dependencies below stay fenced. */
export async function readSelectedHealthRecords(
  database: SqlDatabase,
  selected: readonly SelectedHealthRecord[],
  signal?: AbortSignal,
): Promise<SelectedHealthRecordRead | undefined> {
  const key = (kind: string, id: string) => kind + ':' + id;
  let result: SelectedHealthRecordRead | undefined;
  await database.transaction(async transaction => {
    result = undefined;
    const found = new Map<string, LocalHealthEvidenceRecord>();
    for (const kind of kinds) {
      const ids = selected.flatMap(item => (item.kind === kind ? item.id : []));
      if (!ids.length) continue;
      checkHealthEvidenceAbort(signal);
      const { rows } = await transaction.execute(
        `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes
         FROM ${STORAGE_TABLES[kind].table} r
         WHERE r.id IN (${ids.map(() => '?').join(', ')})
           AND ${currentEvidenceCondition(kind)}
           AND NOT (${recordMarkedDeleted('r.id', `'${kind}'`)})`,
        ids,
      );
      for (const row of rows) {
        const entry = decodeHealthEvidenceRecord(kind, row);
        found.set(key(kind, entry.record.id), entry);
      }
    }
    const records = selected.flatMap(({ kind, id, revision }) => {
      const entry = found.get(key(kind, id));
      return entry && fingerprint(entry.record) === revision ? [entry] : [];
    });
    if (!records.length || records.length !== selected.length) return;
    const dependencies = await readDependencies(transaction, records, signal);
    result = { records, dependencies };
  });
  checkHealthEvidenceAbort(signal);
  return result;
}
