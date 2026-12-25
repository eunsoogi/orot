import {
  listAbsentSourceIds,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import type { LocalHealthEvidenceRecord } from './localEvidenceQueries';

/** Cited sources that a read has no row of, such as an Apple Health sample,
 * which an imported row names under an ID of its own. */
export interface UnloadedSources {
  /** The IDs that something on this device still stood for at the read. */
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
 * cited row names. No other kind may ask: a row that names a deleted source
 * itself would make that source look present. */
export const citesNamedSources = ({ kind }: LocalHealthEvidenceRecord) =>
  kind === 'visit_question' || kind === 'visit_question_record';

async function presentIds(sql: SqlExecutor, ids: readonly string[]) {
  const absent = new Set(await listAbsentSourceIds(sql, ids));
  return new Set(ids.filter(id => !absent.has(id)));
}

/** Reads IDs only, from this device only, and nothing when every source has its
 * row. A withheld source is not present: no record may use it. */
export async function readUnloadedSources(
  database: SqlDatabase,
  transaction: SqlExecutor,
  candidates: readonly LocalHealthEvidenceRecord[],
  dependencies: readonly LocalHealthEvidenceRecord[],
  withheld: ReadonlySet<string>,
): Promise<UnloadedSources> {
  const rows = new Set(
    [...candidates, ...dependencies].map(entry => entry.record.id),
  );
  const present = await presentIds(
    transaction,
    dependencyIds(candidates.filter(citesNamedSources)).filter(
      id => !rows.has(id) && !withheld.has(id),
    ),
  );
  return {
    present,
    async readPresent() {
      let current: ReadonlySet<string> = new Set();
      await database.transaction(async tx => {
        current = await presentIds(tx, [...present]);
      });
      return current;
    },
  };
}
