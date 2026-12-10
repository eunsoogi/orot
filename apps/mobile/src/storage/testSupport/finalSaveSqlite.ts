import type { SqlDatabase, SqlTransaction, SqlValue } from '@orot/storage';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { guardedNativeDatabase } from '../protectedReadEpoch';

type SqlAuthorizer = (action: number, name: string | null) => number;

// The mobile TS configuration excludes Node platform types.
interface SQLiteHandle {
  exec(sql: string): void;
  close(): void;
  setAuthorizer(authorize: SqlAuthorizer | null): void;
  prepare(sql: string): {
    all(...binds: SqlValue[]): Record<string, SqlValue>[];
    get(...binds: SqlValue[]): Record<string, SqlValue> | undefined;
    run(...binds: SqlValue[]): { changes: number | bigint };
  };
}

/** Two real WAL connections. Direct SQL deliberately shares the primary handle
 * with the transaction so the gateway, rather than the fixture, must park it. */
export function openFinalSaveSqlite(owned: boolean) {
  const { mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => SQLiteHandle;
  };
  const directory = mkdtempSync(join(tmpdir(), 'orot-final-save-'));
  const path = join(directory, 'records.sqlite');
  const primary = new DatabaseSync(path);
  const sibling = new DatabaseSync(path);
  primary.exec('PRAGMA journal_mode = WAL');
  sibling.exec('PRAGMA busy_timeout = 0');
  const hooks: {
    afterStatement?: (sql: string, count: number) => void;
    beforeCommit?: () => void;
    transactionAuthorizer?: SqlAuthorizer;
    afterCallback?: () => void;
    direct?: (sql: string) => void;
  } = {};
  const execute: SqlDatabase['execute'] = async (sql, parameters = []) => {
    const statement = primary.prepare(sql);
    if (/^\s*(SELECT|PRAGMA)\b/i.test(sql))
      return { rows: statement.all(...parameters) };
    return {
      rows: [],
      rowsAffected: Number(statement.run(...parameters).changes),
    };
  };
  const transaction: NativeSettledTransaction = async (work, observe) => {
    primary.exec('BEGIN DEFERRED');
    const authorize = hooks.transactionAuthorizer;
    if (authorize) primary.setAuthorizer(authorize);
    let settled = false;
    const end = (commit: boolean) => {
      if (commit) hooks.beforeCommit?.();
      if (authorize) primary.setAuthorizer(null);
      primary.exec(commit ? 'COMMIT' : 'ROLLBACK');
      settled = true;
      observe(commit ? 'committed' : 'rolled_back');
      return { rows: [] };
    };
    const tx: SqlTransaction = {
      async execute(sql, parameters) {
        const result = await execute(sql, parameters);
        hooks.afterStatement?.(sql, result.rows.length);
        return result;
      },
      commit: () => end(true),
      rollback: () => end(false),
    };
    try {
      await work(tx);
      hooks.afterCallback?.();
      if (!settled) tx.commit();
    } catch (error) {
      if (!settled) tx.rollback();
      throw error;
    }
  };
  const database = guardedNativeDatabase<SqlDatabase>(
    {
      execute(sql, parameters) {
        hooks.direct?.(sql);
        return execute(sql, parameters);
      },
      transaction: work => transaction(work, () => {}),
    },
    undefined,
    owned ? transaction : undefined,
  );
  return {
    database,
    sibling,
    hooks,
    close() {
      sibling.close();
      primary.close();
      rmSync(directory, { recursive: true });
    },
  };
}
