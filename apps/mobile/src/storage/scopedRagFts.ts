import type { SqlExecutor, SqlResult, SqlValue } from '@orot/storage';
import { hasMemoryOnlyTempStore } from './memoryOnlyTempStore';
import {
  credit,
  meta,
  sameCounter,
  scopedMutationControlVersion,
  observeScopedMutationControl,
} from './scopedMutationControl';
import {
  accounting,
  catalog,
  exactTopology,
  sameCatalog,
  sameMainAndAccounting,
  virtualDefinition,
  type FtsAccounting,
  type FtsCatalog,
} from './scopedRagFtsAccounting';

type Command =
  | { kind: 'create' | 'drop'; id: number }
  | { kind: 'insert'; id: number; values: string[] }
  | { kind: 'match'; id: number; expression: string; limit: number };
type Run = (
  sql: string,
  values?: SqlValue[],
  classified?: true,
) => Promise<SqlResult>;
type Port = (command: Command) => Promise<SqlResult>;

/** Only the actual guarded native transaction registers this fixed stock FTS
 * port. An ordinary executor, raw SQL, or lookalike table name cannot use it. */
export const ownedScopedRagFtsPorts = new WeakMap<SqlExecutor, Port>();
const tableName = (id: number) => {
  if (!Number.isSafeInteger(id) || id < 1)
    throw new Error('Invalid local FTS identity.');
  return `rag_fts_query_${id}`;
};
function statement(command: Command) {
  const table = `temp.${tableName(command.id)}`;
  if (command.kind === 'create') return { sql: virtualDefinition(table) };
  if (command.kind === 'drop') return { sql: `DROP TABLE IF EXISTS ${table}` };
  if (command.kind === 'match')
    return {
      sql: `SELECT chunk_id FROM ${table} WHERE body MATCH ? ORDER BY bm25(${tableName(command.id)}) ASC, chunk_id ASC LIMIT ?`,
      values: [command.expression, command.limit],
    };
  if (
    !('values' in command) ||
    !command.values.length ||
    command.values.length % 2
  )
    throw new Error('Invalid local FTS batch.');
  return {
    sql: `INSERT INTO ${table} (chunk_id, body) VALUES ${Array.from({ length: command.values.length / 2 }, () => '(?, ?)').join(', ')}`,
    values: command.values,
  };
}
export function executeStockRagFts(tx: SqlExecutor, command: Command) {
  const port = ownedScopedRagFtsPorts.get(tx);
  if (port) return port(command);
  const { sql, values } = statement(command);
  return tx.execute(sql, values);
}

type OperationReceipt = {
  id: number;
  epoch: number;
  control: number;
  serial: number;
  initial: FtsAccounting;
  latest: FtsAccounting;
  rows: FtsCatalog;
  matched: boolean;
};

/** FTS5 can defer shadow writes until its next write or close. Keep a single
 * receipt across the exact stock CREATE/INSERT/MATCH/DROP operation, and
 * credit only after verified DROP. No other submission can share its delta. */
export function createScopedRagFtsPort(
  owner: object,
  run: Run,
  recordCredit: (sql: string) => Promise<SqlResult>,
) {
  const tx = { execute: run };
  let receipt: OperationReceipt | undefined;
  const retire = () => {
    observeScopedMutationControl(owner);
    receipt = undefined;
  };
  return async (
    command: Command,
    serial: number,
    currentEpoch: () => number | undefined,
  ) => {
    const { sql, values } = statement(command);
    const epoch = currentEpoch();
    const control = scopedMutationControlVersion(owner);
    const current = () =>
      epoch !== undefined &&
      currentEpoch() === epoch &&
      scopedMutationControlVersion(owner) === control;
    const table = tableName(command.id);
    let before: FtsAccounting | undefined;
    let original: FtsCatalog | undefined;
    const continuing = receipt;
    try {
      if (
        command.kind === 'create' &&
        serial === 1 &&
        !continuing &&
        current()
      ) {
        const available = await tx.execute(
          "SELECT 1 FROM sqlite_temp_master WHERE type='table' AND name=?",
          [meta],
        );
        if (available.rows.length === 1 && (await hasMemoryOnlyTempStore(tx))) {
          original = await catalog(tx, table);
          if (!original.length) before = await accounting(tx);
        }
      } else if (
        command.kind !== 'create' &&
        continuing?.id === command.id &&
        continuing.serial + 1 === serial &&
        continuing.epoch === epoch &&
        continuing.control === control &&
        (!continuing.matched || command.kind === 'drop') &&
        current() &&
        (await hasMemoryOnlyTempStore(tx))
      ) {
        original = await catalog(tx, table);
        if (sameCatalog(original, continuing.rows)) {
          const observed = await accounting(tx);
          if (
            observed &&
            sameMainAndAccounting(observed, continuing.latest) &&
            observed.local === continuing.latest.local
          )
            before = observed;
        }
      }
    } catch {
      // The extra metadata proof is optional, never the actual search.
    }
    if (!before || !original || !current() || epoch === undefined) {
      retire();
      return run(sql, values);
    }
    let result: SqlResult;
    try {
      result = await run(sql, values, true);
    } catch (error) {
      retire();
      throw error;
    }
    try {
      const after = await accounting(tx);
      const topology = await catalog(tx, table);
      const valid =
        command.kind === 'create'
          ? exactTopology(topology, table)
          : command.kind === 'drop'
            ? topology.length === 0
            : sameCatalog(original, topology);
      if (
        !after ||
        !valid ||
        !current() ||
        !sameMainAndAccounting(after, before) ||
        after.local < before.local
      )
        throw new Error('FTS operation proof retired.');
      const initial = continuing?.initial ?? before;
      if (command.kind === 'drop') {
        const delta = after.local - initial.local;
        if (!sameCounter(delta) || !sameCounter(delta + 1))
          throw new Error('FTS mutation count retired.');
        await recordCredit(credit(delta));
        const credited = await accounting(tx);
        if (
          !credited ||
          !current() ||
          credited.local !== after.local + 1 ||
          credited.accounted !== after.accounted + delta + 1 ||
          credited.schema !== after.schema ||
          credited.data !== after.data
        )
          throw new Error('FTS credit proof retired.');
        receipt = undefined;
      } else {
        receipt = {
          id: command.id,
          epoch,
          control,
          serial,
          initial,
          latest: after,
          rows: topology,
          matched: command.kind === 'match',
        };
      }
    } catch {
      retire();
    }
    return result;
  };
}
