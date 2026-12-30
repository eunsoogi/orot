import { admittedScopedCanonicalWriter } from './scopedCanonicalWriterAdmission';
import { admittedCanonicalWriterStatement } from './scopedCanonicalWriterStatements';
import type { SqlExecutor, SqlResult, SqlValue } from '@orot/storage';
import { credit, identifier, meta, sameCounter } from './scopedMutationControl';
import {
  canonicalWriterOwnsEvent,
  proveScopedCanonicalWriterTable,
  writerEventsTable,
  type CanonicalWriterEvent,
} from './scopedCanonicalWriterRows';
import type { ScopedCanonicalWriterIdentity } from './scopedCanonicalWriterIdentity';

type Run = (sql: string, parameters?: SqlValue[]) => Promise<SqlResult>;
const changeEvents = ['INSERT', 'UPDATE', 'DELETE'] as const;
export async function setupCanonicalWriterEvents(run: Run) {
  await run(
    `CREATE TEMP TABLE IF NOT EXISTS ${writerEventsTable} (event_id INTEGER PRIMARY KEY,scope INTEGER NOT NULL,table_name TEXT NOT NULL,event_kind TEXT NOT NULL,old_key TEXT,new_key TEXT)`,
  );
}
/** A declared writer table is not irrelevant: each actual OLD/NEW event must
 * await exact source-independent stock writer settlement. */
export async function watchCanonicalWriterEvents(
  run: Run,
  tx: SqlExecutor,
  scope: number,
  table: string,
) {
  const proved = await proveScopedCanonicalWriterTable(tx, table);
  if (!proved) throw new Error('Canonical writer row proof unavailable.');
  const key = (alias: string) =>
    `json_array(${proved.columns.map(column => `${alias}.${column}`).join(',')})`;
  for (const event of changeEvents) {
    const old = event === 'INSERT' ? 'NULL' : key('OLD');
    const next = event === 'DELETE' ? 'NULL' : key('NEW');
    await run(
      `CREATE TEMP TRIGGER IF NOT EXISTS orot_scope_watch_${scope}_${table}_AFTER_${event} AFTER ${event} ON main.${identifier(table)} BEGIN INSERT INTO ${writerEventsTable} (scope,table_name,event_kind,old_key,new_key) VALUES (${scope},'${table}','${event}',${old},${next}); UPDATE ${meta} SET accounted=accounted+2; END`,
    );
  }
}
export async function noPendingCanonicalWriterEvents(
  tx: SqlExecutor,
  scope: number,
) {
  const { rows } = await tx.execute(
    `SELECT 1 FROM temp.${writerEventsTable} WHERE scope=? LIMIT 1`,
    [scope],
  );
  return rows.length === 0;
}
export async function discardCanonicalWriterEvents(run: Run, scope: number) {
  const removed = await run(
    `DELETE FROM temp.${writerEventsTable} WHERE scope=?`,
    [scope],
  );
  if (!sameCounter(removed.rowsAffected))
    throw new Error('Writer receipt cleanup unavailable.');
  await run(credit(removed.rowsAffected));
}
function decode(
  row: Record<string, unknown>,
): CanonicalWriterEvent | undefined {
  const { event_id, table_name, event_kind, old_key, new_key } = row;
  if (
    !sameCounter(event_id) ||
    typeof table_name !== 'string' ||
    (event_kind !== 'INSERT' &&
      event_kind !== 'UPDATE' &&
      event_kind !== 'DELETE')
  )
    return;
  try {
    const parse = (value: unknown) =>
      value === null
        ? null
        : typeof value === 'string'
          ? JSON.parse(value)
          : undefined;
    const old = parse(old_key),
      next = parse(new_key);
    if (old === undefined || next === undefined) return;
    return {
      eventId: event_id,
      table: table_name,
      event: event_kind,
      old,
      next,
    };
  } catch {
    return;
  }
}
/** Sample only the events created by this actual native statement. Prior
 * unproved events stay pending, even when the same key is later written by
 * an authentic writer. Same transaction rollback retires the new events. */
export async function settleCanonicalWriterStatement<T>(input: {
  identity: ScopedCanonicalWriterIdentity;
  read: Run;
  control: Run;
  current(): boolean;
  statement: () => Promise<T>;
}): Promise<T> {
  const { identity, read, control, current, statement } = input;
  let prior: number | undefined;
  try {
    const { rows } = await read(
      `SELECT coalesce(MAX(event_id),0) AS latest FROM temp.${writerEventsTable}`,
    );
    if (rows.length === 1 && sameCounter(rows[0]?.latest) && current())
      prior = rows[0].latest;
  } catch {
    /* no active native writer receipt */
  }
  const value = await statement();
  if (prior === undefined || !current()) return value;
  try {
    const { rows } = await read(
      `SELECT event_id,table_name,event_kind,old_key,new_key FROM temp.${writerEventsTable} WHERE event_id>? ORDER BY event_id`,
      [prior],
    );
    if (!rows.length || !current()) return value;
    const events = rows.map(decode);
    if (
      !events.every(
        event =>
          event &&
          event.eventId > prior! &&
          canonicalWriterOwnsEvent(identity, event),
      )
    )
      return value;
    const removed = await control(
      `DELETE FROM temp.${writerEventsTable} WHERE event_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(events.map(event => event!.eventId))],
    );
    if (removed.rowsAffected !== rows.length) return value;
    await control(credit(rows.length));
  } catch {
    /* unproved events or accounting mismatch remain strict */
  }
  return value;
}

export function runOwnedCanonicalWriterStatement<T>(input: {
  executor: SqlExecutor;
  sql: string;
  bindings?: SqlValue[];
  read: Run;
  control: Run;
  current(): boolean;
  statement: () => Promise<T>;
}) {
  const identity = admittedScopedCanonicalWriter(input.executor);
  if (
    !identity ||
    !input.current() ||
    !admittedCanonicalWriterStatement(identity, input.sql, input.bindings)
  )
    return input.statement();
  return settleCanonicalWriterStatement({ ...input, identity });
}
