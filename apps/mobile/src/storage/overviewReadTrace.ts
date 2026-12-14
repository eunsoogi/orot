import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import type { SqlDatabase } from '@orot/storage';
import {
  errorFields,
  failureKind,
  failureReason,
  overviewQueryName,
  overviewTraceReasons,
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
  /** Acquire an owner; a failure here is the open phase. */
  open<T>(work: () => Promise<T>): Promise<T>;
  /** A failure that escaped the card read: execute if a shared-database
   * statement threw it, otherwise decode. */
  fail(error: unknown): void;
  /** A rejection after SQL succeeded, with no exception. */
  reject(reason: string): void;
  commit(outcome: OverviewCommit, reason?: string): void;
  /** End with the version recorded for this read's own owner, or
   * `unavailable`. Never runs SQL. */
  end(database?: SqlDatabase): void;
};

const failedQueries = new WeakMap<object, string>();
const registeredReasons = new Set<string>(overviewTraceReasons);
/** Only registered reasons leave JS; the native witness drops any other. */
const reasonToken = (reason: string | undefined) => {
  if (reason === undefined) return undefined;
  // A same-schema future DTO is rejected before display. Reuse a native
  // structure token without emitting unknown keys, values, or errors.
  const token =
    reason === 'unsupported_saved_question_format'
      ? 'unsupported_structure'
      : reason;
  return registeredReasons.has(token) ? token : 'unregistered';
};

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

/** #3150 (QA): the schema version of each initialized owner, recorded when
 * its startup finished migrating it, so no trace ever queries the database
 * (a version query could queue ahead of a card read on the serial
 * connection). A trace reports only its own owner's recorded version: an
 * unknown owner, or one whose startup has not finished or failed, is
 * `unavailable`, never another owner's version. */
const schemaVersions = new WeakMap<object, string>();

export function noteOverviewSchemaVersion(
  owner: SqlDatabase,
  version: number,
  /** The facades card reads use for this owner; built only while enabled. */
  facades?: () => readonly SqlDatabase[],
) {
  try {
    if (!enabled()) return;
    const value = Number.isSafeInteger(version) ? String(version) : 'unknown';
    for (const each of [owner, ...(facades?.() ?? [])])
      schemaVersions.set(each, value);
  } catch {
    // Diagnostics never alter startup.
  }
}

function enabled() {
  return readProviderDiagnosticsBridge() !== undefined;
}

function randomId() {
  return Math.floor(Math.random() * 0x100000000)
    .toString(16)
    .padStart(8, '0');
}

/** Undefined unless the opt-in diagnostics flag is on: then nothing changes. */
export function beginOverviewReadTrace(
  card: OverviewTraceCard,
  path: OverviewTracePath,
): OverviewReadTrace | undefined {
  if (!enabled()) return;
  const id = randomId();
  let failed = false;
  const report = (fields: Fields) => {
    try {
      const body = Object.entries(fields)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
      readProviderDiagnosticsBridge()?.report(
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
      s: reasonToken(failureReason(error)),
    };
  };
  return {
    id,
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
      const q =
        error && typeof error === 'object'
          ? failedQueries.get(error)
          : undefined;
      report({
        p: q !== undefined ? 'execute' : 'decode',
        q,
        r: 'failed',
        ...tokens(error),
      });
    },
    reject: reason =>
      report({ p: 'decode', r: 'reject', s: reasonToken(reason) }),
    commit: (outcome, reason) =>
      report({ p: 'commit', r: outcome, s: reasonToken(reason) }),
    end(database) {
      const v = (database && schemaVersions.get(database)) || 'unavailable';
      report({ p: 'schema', v });
    },
  };
}
