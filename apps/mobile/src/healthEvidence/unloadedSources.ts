import {
  listUnusableSourceIds,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import type { LocalHealthEvidenceRecord } from './localEvidenceQueries';
import { usableSourceEvidence } from './usableSourceEvidence';

/** Cited sources that a read has no row of. Such a source is an Apple Health
 * sample, which an imported row names under an ID of its own, or an entered
 * history entry. Any other is gone: deleted, replaced, or kept from AI. */
export interface UnloadedSources {
  /** The IDs that a reader could still use at the read. */
  readonly present: ReadonlySet<string>;
  /** Asks again, before the records are used. */
  readPresent(): Promise<ReadonlySet<string>>;
}

/** Every row that these records name as a source. */
export function dependencyIds(
  records: readonly LocalHealthEvidenceRecord[],
): string[] {
  const ids = new Set<string>();
  for (const { kind, record } of records) {
    for (const id of record.provenance.sourceRecordIds) ids.add(id);
    if (kind === 'evidence_span' && 'sourceRecordId' in record)
      ids.add(record.sourceRecordId);
    if (kind === 'transcript_segment' && 'recordingSourceId' in record)
      ids.add(record.recordingSourceId);
  }
  return [...ids];
}

/** A question, and the answer that copies its sources, stores the IDs that the
 * cited row names. */
export const citesNamedSources = ({ kind }: LocalHealthEvidenceRecord) =>
  kind === 'visit_question' || kind === 'visit_question_record';

async function presentIds(sql: SqlExecutor, ids: readonly string[]) {
  const gone = new Set(
    await listUnusableSourceIds(sql, ids, usableSourceEvidence),
  );
  return new Set(ids.filter(id => !gone.has(id)));
}

/** Reads IDs only, from this device only, and nothing when every source has its
 * row. */
export async function readUnloadedSources(
  database: SqlDatabase,
  transaction: SqlExecutor,
  candidates: readonly LocalHealthEvidenceRecord[],
  dependencies: readonly LocalHealthEvidenceRecord[],
): Promise<UnloadedSources> {
  const rows = new Set(
    [...candidates, ...dependencies].map(entry => entry.record.id),
  );
  const present = await presentIds(
    transaction,
    dependencyIds(candidates.filter(citesNamedSources)).filter(
      id => !rows.has(id),
    ),
  );
  return {
    present,
    async readPresent() {
      if (!present.size) return present;
      let current: ReadonlySet<string> = new Set();
      await database.transaction(async tx => {
        current = await presentIds(tx, [...present]);
      });
      return current;
    },
  };
}
