import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from './protectedReadEpoch';
import { ownedScopedRecordEpoch } from './scopedMutationControl';
import {
  readRecentAgentMemoryTapSchema,
  recentAgentMemoryTapCookie,
  recentAgentMemoryTapTable,
  recentAgentMemoryTapSequence,
} from './recentAgentMemoryTapSchema';
type Incarnation = Readonly<{
  database: SqlDatabase;
  owner: object;
  epoch: number;
  stamp?: string;
  cookie?: number;
}>;
const original = new WeakMap<PersistedMemoryRecord, Incarnation>();
/** The existing canonical retained-memory tap stamp tracks incarnation, even
 * when a changed row is restored byte-for-byte. Capture only inside the very
 * same native transaction that admitted the actual memory to model evidence.
 * Recent list eligibility is separate: a linked memory can still have a
 * positive native row incarnation, and its actual model reader owns consent
 * and parent/deletion admission. */
export async function rememberAgentMemoryEvidenceIncarnations(
  database: SqlDatabase,
  tx: SqlExecutor,
  records: readonly PersistedMemoryRecord[],
  admitted: ReadonlyMap<PersistedMemoryRecord, string>,
) {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner || !records.length) return;
  const epoch = ownedScopedRecordEpoch(tx, owner);
  if (epoch === undefined) return;
  const base = { database, owner, epoch };
  for (const record of records) original.set(record, base);
  try {
    const cookie = recentAgentMemoryTapCookie(
      (await readRecentAgentMemoryTapSchema(tx)).rows,
    );
    if (cookie === undefined) return;
    const { rows } = await tx.execute(
      `SELECT m.id,m.record_json,CAST(r.stamp AS TEXT) AS stamp FROM agent_memory_records m JOIN ${recentAgentMemoryTapTable} r ON r.id=m.id JOIN ${recentAgentMemoryTapSequence} s ON s.singleton=1 AND typeof(s.value)='integer' AND s.value>=r.stamp WHERE m.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify([...admitted.keys()].map(record => record.id))],
    );
    if (ownedScopedRecordEpoch(tx, owner) !== epoch) return;
    const stamps = new Map(
      rows
        .filter(
          row =>
            typeof row.id === 'string' &&
            typeof row.record_json === 'string' &&
            typeof row.stamp === 'string' &&
            /^[1-9][0-9]{0,18}$/u.test(row.stamp),
        )
        .map(row => [row.id, row]),
    );
    for (const [record, serialized] of admitted) {
      const row = stamps.get(record.id);
      if (row?.record_json === serialized && typeof row.stamp === 'string')
        original.set(record, { ...base, stamp: row.stamp, cookie });
    }
  } catch {
    /* older or unproved owner keeps the strict original epoch */
  }
}
/** Only the actual consumed record's incarnation matters. A different memory
 * or raw health write is not a reason to discard this unchanged source. */
export async function confirmAgentMemoryEvidenceIncarnation(
  record: PersistedMemoryRecord,
  signal: AbortSignal,
) {
  const receipt = original.get(record);
  if (!receipt) return !signal.aborted; // existing non-native adapter owns its source validation
  const { database, owner, epoch, stamp, cookie } = receipt;
  const live = () =>
    !signal.aborted && protectedDatabaseOwnerIdentity(database) === owner;
  if (!live()) return false;
  const current = settledRecordMutation(database);
  if (current === undefined) return false;
  if (stamp === undefined || cookie === undefined) return current === epoch;
  let valid = false;
  try {
    await database.transaction(async tx => {
      if (!live() || ownedScopedRecordEpoch(tx, owner) !== current) return;
      if (
        recentAgentMemoryTapCookie(
          (await readRecentAgentMemoryTapSchema(tx)).rows,
        ) !== cookie
      )
        return;
      const { rows } = await tx.execute(
        `SELECT 1 FROM agent_memory_records m JOIN ${recentAgentMemoryTapTable} r ON r.id=m.id JOIN ${recentAgentMemoryTapSequence} s ON s.singleton=1 AND typeof(s.value)='integer' AND s.value>=r.stamp WHERE m.id=? AND CAST(r.stamp AS TEXT)=?`,
        [record.id, stamp],
      );
      valid =
        rows.length === 1 && ownedScopedRecordEpoch(tx, owner) === current;
    });
  } catch {
    return false;
  }
  return valid && live() && settledRecordMutation(database) === current;
}
