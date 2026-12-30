import type { SqlExecutor, SqlResult, SqlValue } from '@orot/storage';
import {
  canonicalMutationKey,
  canonicalMutationTable,
} from './scopedMutationKeys';

const controls = new WeakMap<object, number>();

/** This counter does not classify evidence scope. It only closes the witness
 * when a connection control or unsupported statement cannot be accounted for
 * by the stock OLD/NEW row triggers. */
export function scopedMutationControlVersion(owner: object) {
  return controls.get(owner) ?? 0;
}

export function observeScopedMutationControl(
  owner: object,
  statement?: string | null,
) {
  // A native terminal control or the exact owned TEMP witness statement
  // is accounted separately. Ordinary DML still requires actual row proof.
  if (
    statement === null ||
    (statement !== undefined &&
      /^\s*(?:INSERT|UPDATE|DELETE)\b/i.test(statement) &&
      !/;|orot_scope_|\b(?:REPLACE|load_extension|writefile|eval)\b/i.test(
        statement,
      ))
  )
    return;
  controls.set(owner, scopedMutationControlVersion(owner) + 1);
}

type OwnedTransaction = {
  readEpoch: () => number | undefined;
  commit: (requireCurrent: () => void) => SqlResult;
  owner: object;
  writerIdentityKey: object;
  recordEpoch: () => number | undefined;
  scopedControl: (sql: string, parameters?: SqlValue[]) => Promise<SqlResult>;
};
export const ownedTransactions = new WeakMap<SqlExecutor, OwnedTransaction>();

/** Only a live native-owned transaction can seal a final read proof. */
export function ownedTransactionReadEpoch(tx: SqlExecutor) {
  return ownedTransactions.get(tx)?.readEpoch();
}

/** A last-action fence must use this callback's exact native settlement port,
 * not an arbitrary executor or the driver's implicit post-callback COMMIT. */
export function ownedTransactionCommit(tx: SqlExecutor | undefined) {
  return tx && ownedTransactions.get(tx)?.commit;
}

/** Same native owner and record epoch, also inside the borrowed save writer. */
export function ownedScopedRecordEpoch(tx: SqlExecutor, owner: object) {
  const transaction = ownedTransactions.get(tx);
  return transaction?.owner === owner ? transaction.recordEpoch() : undefined;
}

/** Only the stock witness's connection-local metadata uses this port. It
 * bypasses neither the native statement guard nor transaction settlement. */
export function executeScopedMutationControl(
  tx: SqlExecutor,
  owner: object,
  sql: string,
  parameters?: SqlValue[],
) {
  const transaction = ownedTransactions.get(tx);
  if (
    transaction?.owner !== owner ||
    transaction.recordEpoch() === undefined ||
    !/^\s*(?:CREATE TEMP (?:TABLE|TRIGGER) IF NOT EXISTS |DROP (?:TRIGGER|TABLE) IF EXISTS temp\.|INSERT (?:OR IGNORE )?INTO temp\.|UPDATE temp\.|DELETE FROM temp\.)orot_scope_/i.test(
      sql,
    )
  )
    throw new Error('Scoped mutation control is unavailable.');
  return transaction.scopedControl(sql, parameters);
}

/** Lends the existing native owner only for the diagnostic callback. */
export async function withObservedTransactionOwner<T>(
  tx: SqlExecutor,
  observed: SqlExecutor,
  operation: () => Promise<T>,
): Promise<T> {
  const owner = ownedTransactions.get(tx);
  if (!owner || ownedTransactions.has(observed)) return operation();
  let active = true;
  const expired = 'The observed transaction ended.';
  ownedTransactions.set(observed, {
    owner: owner.owner,
    writerIdentityKey: owner.writerIdentityKey,
    readEpoch: () => (active ? owner.readEpoch() : undefined),
    recordEpoch: () => (active ? owner.recordEpoch() : undefined),
    scopedControl(sql, parameters) {
      if (!active) throw new Error(expired);
      return owner.scopedControl(sql, parameters);
    },
    commit(requireCurrent) {
      if (!active) throw new Error(expired);
      return owner.commit(() => {
        if (!active) throw new Error(expired);
        requireCurrent();
      });
    },
  });
  try {
    return await operation();
  } finally {
    active = false;
    ownedTransactions.delete(observed);
  }
}

type ScopeValue = string | number | boolean | null;
type Predicate = (alias: string, bind: (index: number) => string) => string;
export type ScopedMutationRule =
  | { table: string; kind: 'irrelevant' }
  | { table: string; kind: 'canonical-writer' }
  | { table: 'health_context_generation'; kind: 'health-generation' }
  | { table: 'recent_catalog_revision_v1'; kind: 'recent-catalog' }
  | { table: 'conversation_journal_epoch'; kind: 'journal-epoch' }
  | {
      table: 'agent_memory_recent_tap_sequence_v1';
      kind: 'agent-memory-recent-tap';
    }
  | {
      table: string;
      kind: 'relevant';
      parameters: readonly ScopeValue[];
      matches: Predicate;
      /** Independent count-only cohorts, each with its own OLD/NEW transition. */
      membership?: readonly Predicate[];
      /** Exact correlated UPDATE content predicate; defaults to OLD or NEW. */
      updates?: (
        oldAlias: string,
        nextAlias: string,
        bind: (index: number) => string,
      ) => string;
    };

export const meta = 'orot_scope_meta';
export const scopes = 'orot_scope_flags';
export const rulesTable = 'orot_scope_rules';
const events = ['INSERT', 'UPDATE', 'DELETE'] as const;
export const identifier = (value: string) => {
  if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(value))
    throw new Error('Unsupported scope table.');
  return '"' + value + '"';
};
type Execute = (sql: string, parameters?: SqlValue[]) => Promise<unknown>;
export const credit = (count: number) =>
  `UPDATE temp.${meta} SET accounted=accounted+${count}+1`;
export const sameCounter = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Counts an ordinary main row event exactly once. Every observer write also
 * contributes an explicit credit, so an unobserved SQL write cannot masquerade
 * as a known outside event. Each active scope independently declares tables. */
export function auditTriggerSQL(table: string, event: (typeof events)[number]) {
  const name = identifier(table);
  return `CREATE TEMP TRIGGER IF NOT EXISTS orot_scope_audit_${table}_${event}
      AFTER ${event} ON main.${name} BEGIN
      UPDATE ${scopes} SET unknown=1 WHERE unknown=0 AND NOT EXISTS
      (SELECT 1 FROM ${rulesTable} WHERE scope=${scopes}.id AND table_name='${table}');
      UPDATE ${meta} SET accounted=accounted+2+changes(); END`;
}
export async function auditTable(run: Execute, table: string) {
  for (const event of events) await run(auditTriggerSQL(table, event));
}

export async function watchTable(
  run: Execute,
  tx: SqlExecutor,
  id: number,
  rule: Extract<ScopedMutationRule, { kind: 'relevant' }>,
  replacementTargets: ReadonlySet<string> | undefined,
) {
  const table = identifier(rule.table);
  const bind = (index: number) => {
    if (
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= rule.parameters.length
    )
      throw new Error('Invalid scoped predicate binding.');
    return `json_extract((SELECT args FROM ${rulesTable} WHERE scope=${id} AND table_name='${rule.table}'),'$[${index}]')`;
  };
  const checked = (sql: string) => {
    if (!sql || sql.includes(';') || sql.includes('?'))
      throw new Error('Invalid scoped predicate.');
    return `(${sql})`;
  };
  const predicate = (make: Predicate, alias: string) =>
    checked(make(alias, bind));
  // NULL never proves that a relevant row was outside.
  const matches = (alias: string) =>
    `coalesce(${predicate(rule.matches, alias)},1)`;
  const cohorts = rule.membership ?? [];
  const included = (cohort: Predicate, alias: string) =>
    `CASE WHEN ${predicate(cohort, alias)} THEN 1 WHEN ${predicate(cohort, alias)} IS NULL THEN NULL ELSE 0 END`;
  const member = (alias: string) =>
    [
      matches(alias),
      ...cohorts.map(cohort => `coalesce(${predicate(cohort, alias)},1)`),
    ].join(' OR ');
  const transition = (old: string, next: string) =>
    [
      ...(rule.updates
        ? [`coalesce(${checked(rule.updates(old, next, bind))},1)`]
        : [matches(old), matches(next)]),
      ...cohorts.map(
        cohort =>
          `coalesce((${included(cohort, old)} <> ${included(cohort, next)}),1)`,
      ),
    ].join(' OR ');
  // Only complete live catalog evidence rules out an implicit old victim.
  // Unsupported schemas/trigger targets fail closed on an actual row event,
  // not a BEFORE attempt that SQLite ignores without any record mutation.
  const canonical =
    (await canonicalMutationKey(tx, rule.table)) ??
    (await canonicalMutationTable(tx, rule.table));
  const unsupported =
    !canonical ||
    !replacementTargets ||
    replacementTargets.has(rule.table.toLowerCase());
  for (const [event, eventPredicate] of [
    ['INSERT', member('NEW')],
    ['UPDATE', transition('OLD', 'NEW')],
    ['DELETE', member('OLD')],
  ] as const) {
    const uncertain = unsupported && event !== 'DELETE';
    const update = uncertain
      ? `UPDATE ${scopes} SET unknown=1,touched=CASE WHEN (${eventPredicate}) THEN 1 ELSE touched END WHERE id=${id} AND (unknown=0 OR (touched=0 AND (${eventPredicate})))`
      : `UPDATE ${scopes} SET touched=1 WHERE id=${id} AND touched=0`;
    await run(`CREATE TEMP TRIGGER IF NOT EXISTS orot_scope_watch_${id}_${rule.table}_AFTER_${event}
      AFTER ${event} ON main.${table} WHEN ${uncertain ? '1' : eventPredicate} BEGIN
      ${update};
      UPDATE ${meta} SET accounted=accounted+1+changes(); END`);
  }
}
