import { NativeModules } from 'react-native';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  errorFields,
  failureKind,
  failureReason,
  overviewQueryName,
  sqliteCode,
} from './overviewTraceLabels';

export type OverviewTraceCard =
  'visit_questions' | 'health_summary' | 'possibility' | 'daily_report';
export type OverviewTracePath = 'startup' | 'live';
/** open: owner/database/storage acquisition. execute: one SQL statement or
 * storage call. decode: the app's interpretation after SQL succeeded.
 * commit: the card's display judgment. schema: database version. */
export type OverviewTracePhase =
  'open' | 'execute' | 'decode' | 'commit' | 'schema';
export type OverviewCommit = 'shown' | 'empty' | 'error' | 'unavailable';

type Fields = Partial<Record<'p' | 'q' | 'r' | 'c' | 'e' | 's' | 'v', string>>;

export type OverviewReadTrace = {
  readonly id: string;
  /** A transaction executor with every statement reported under this
   * trace. Databases themselves are never wrapped: owners are compared by
   * identity. */
  tx<T extends SqlExecutor>(tx: T): T;
  /** The same object, with each async method reported as `<name>.<method>`. */
  port<T extends object>(name: string, target: T): T;
  /** Acquire an owner; a failure here is the open phase. */
  open<T>(work: () => Promise<T>): Promise<T>;
  /** A failure that escaped the card read: execute if a traced statement
   * threw it, otherwise decode. */
  fail(error: unknown): void;
  /** A rejection after SQL succeeded, with no exception. */
  reject(reason: string): void;
  commit(outcome: OverviewCommit, reason?: string): void;
  /** Record the schema version once per process, after the read. */
  end(database?: SqlDatabase): void;
};

const carriers = new WeakMap<object, OverviewReadTrace>();
const failedQueries = new WeakMap<object, string>();

/** Tag a failed shared-database statement's error with its fixed query
 * name, so a card trace can name the query without wrapping the database. */
export function noteOverviewSqlFailure(error: unknown, sql: string) {
  try {
    if (error && typeof error === 'object' && !failedQueries.has(error))
      failedQueries.set(error, overviewQueryName(sql));
  } catch {
    // Diagnostics never alter the read.
  }
}
let schemaVersion: Promise<string> | undefined;

/** Read `user_version` once per process, outside any card read or failure
 * path (with `SELECT`, which is not a mutation); every trace then ends with
 * it. Only while the diagnostics flag is on. */
export function primeOverviewSchemaVersion(database: SqlDatabase) {
  try {
    if (schemaVersion || !enabled()) return;
    schemaVersion = database
      .execute('SELECT user_version FROM pragma_user_version')
      .then(({ rows }) => {
        const value = rows[0]?.user_version;
        return typeof value === 'number' && Number.isSafeInteger(value)
          ? String(value)
          : 'unknown';
      })
      .catch(() => 'unavailable');
  } catch {
    // Diagnostics never alter the read.
  }
}

function enabled() {
  try {
    return NativeModules.OrotProviderDiagnostics?.enabled === true;
  } catch {
    return false;
  }
}

const snake = (key: string) =>
  key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`).slice(0, 40);

function randomId() {
  return Math.floor(Math.random() * 0x100000000)
    .toString(16)
    .padStart(8, '0');
}

/** A rejection noted on any traced database, transaction or port. */
export function noteOverviewReject(carrier: unknown, reason: string) {
  try {
    if (carrier && typeof carrier === 'object')
      carriers.get(carrier)?.reject(reason);
  } catch {
    // Diagnostics never alter the read.
  }
}

/** Undefined unless the opt-in diagnostics flag is on: then nothing changes. */
export function beginOverviewReadTrace(
  card: OverviewTraceCard,
  path: OverviewTracePath,
): OverviewReadTrace | undefined {
  if (!enabled()) return;
  const id = randomId();
  const thrown = new WeakSet<object>();
  let failed = false;
  const report = (fields: Fields) => {
    try {
      const body = Object.entries(fields)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
      NativeModules.OrotProviderDiagnostics?.report(
        'overview_trace',
        card,
        `t=${id} path=${path} ${body}`,
      );
    } catch {
      // Diagnostics never alter the read.
    }
  };
  const tokens = (error: unknown) => {
    const message = errorFields(error)?.message;
    const code = message === undefined ? undefined : sqliteCode(message);
    return {
      c: failureKind(error),
      e: code === undefined ? undefined : String(code),
      s: failureReason(error),
    };
  };
  const observe = async <T>(q: string, work: () => Promise<T>) => {
    try {
      const value = await work();
      report({ p: 'execute', q, r: 'ok' });
      return value;
    } catch (error) {
      if (error && typeof error === 'object') thrown.add(error);
      report({ p: 'execute', q, r: 'failed', ...tokens(error) });
      throw error;
    }
  };
  const tracedExecutor = <T extends SqlExecutor>(executor: T): T => {
    const traced = new Proxy(executor, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (key === 'execute')
          return (sql: string, binds?: unknown[]) =>
            observe(overviewQueryName(sql), () =>
              (value as SqlExecutor['execute']).call(
                target,
                sql,
                binds as never,
              ),
            );
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    carriers.set(traced, trace);
    return traced;
  };
  const trace: OverviewReadTrace = {
    id,
    tx: tx => tracedExecutor(tx),
    port(name, target) {
      const traced = new Proxy(target, {
        get(object, key) {
          const value = Reflect.get(object, key, object);
          if (typeof value !== 'function' || typeof key !== 'string')
            return value;
          return (...args: unknown[]) => {
            const result = value.apply(object, args);
            return result && typeof result.then === 'function'
              ? observe(`${name}.${snake(key)}`, () => result)
              : result;
          };
        },
      });
      carriers.set(traced, trace);
      return traced;
    },
    async open(work) {
      try {
        return await work();
      } catch (error) {
        failed = true;
        report({ p: 'open', r: 'failed', ...tokens(error) });
        throw error;
      }
    },
    fail(error) {
      if (failed) return;
      failed = true;
      const known = !!error && typeof error === 'object';
      const q = known ? failedQueries.get(error) : undefined;
      const fromSql = q !== undefined || (known && thrown.has(error));
      report({
        p: fromSql ? 'execute' : 'decode',
        q,
        r: 'failed',
        ...tokens(error),
      });
    },
    reject: reason => report({ p: 'decode', r: 'reject', s: reason }),
    commit: (outcome, reason) => report({ p: 'commit', r: outcome, s: reason }),
    end(database) {
      try {
        if (database) primeOverviewSchemaVersion(database);
        schemaVersion?.then(v => report({ p: 'schema', v })).catch(() => {});
      } catch {
        // Diagnostics never alter the read.
      }
    },
  };
  return trace;
}

/** The traced transaction executor when tracing, else the same one. */
export const tracedTx = <T extends SqlExecutor>(
  trace: OverviewReadTrace | undefined,
  tx: T,
) => (trace ? trace.tx(tx) : tx);
