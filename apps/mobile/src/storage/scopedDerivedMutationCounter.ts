import type { SqlExecutor, SqlResult } from '@orot/storage';
import {
  auditTriggerSQL,
  identifier,
  meta,
  sameCounter,
} from './scopedMutationControl';

type Event =
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'UPDATE OF id, record_json'
  | 'UPDATE OF recent_metadata_version';
export type DerivedCounterEvent = {
  table: string;
  event: Event;
  guard: string;
  increments: readonly number[];
  sql: string;
};
export type DerivedCounter = {
  table: string;
  audit: string;
  identity?: 'id' | 'singleton';
  fields: readonly { name: string; allowed: readonly number[] }[];
  events: readonly DerivedCounterEvent[];
  optionalTriggers?: readonly string[];
};
const events = ['INSERT', 'UPDATE', 'DELETE'] as const;
const stored = (sql: string) =>
  sql.replace(
    /^CREATE (?:TEMP )?TRIGGER(?: IF NOT EXISTS)? /u,
    'CREATE TRIGGER ',
  );
type Run = (sql: string) => Promise<SqlResult>;
function requiredCounters(spec: DerivedCounter) {
  return [
    ...spec.fields.flatMap(({ name }) => [
      `expected_${name}`,
      `actual_${name}`,
    ]),
    'invalid',
  ];
}
function counterTriggers(spec: DerivedCounter) {
  const { audit, fields, table } = spec;
  const identity = spec.identity ?? 'singleton';
  const count = `UPDATE ${meta} SET accounted=accounted+2;`;
  const prefix = `orot_scope_audit_counter_${table}`;
  const expected = spec.events.map((e, index) => {
    const increments = fields
      .map(
        ({ name }, i) => `expected_${name}=expected_${name}+${e.increments[i]}`,
      )
      .join(',');
    return `CREATE TEMP TRIGGER IF NOT EXISTS ${prefix}_expected_${index} AFTER ${e.event} ON main.${identifier(e.table)} WHEN ${e.guard} BEGIN UPDATE ${audit} SET ${increments}; ${count} END`;
  });
  const valid = [
    `OLD.${identity}=1`,
    `NEW.${identity}=1`,
    ...fields.flatMap(({ name, allowed }) => [
      `typeof(OLD.${name})='integer'`,
      `typeof(NEW.${name})='integer'`,
      `NEW.${name}-OLD.${name} IN (${allowed.join(',')})`,
    ]),
  ].join(' AND ');
  const actual = fields
    .map(
      ({ name }) =>
        `actual_${name}=actual_${name}+CASE WHEN ${valid} THEN NEW.${name}-OLD.${name} ELSE 0 END`,
    )
    .join(',');
  const update = `CREATE TEMP TRIGGER IF NOT EXISTS ${prefix}_actual_update AFTER UPDATE ON main.${identifier(table)} BEGIN UPDATE ${audit} SET ${actual},invalid=invalid+CASE WHEN ${valid} THEN 0 ELSE 1 END; ${count} END`;
  const invalid = ['INSERT', 'DELETE'].map(
    event =>
      `CREATE TEMP TRIGGER IF NOT EXISTS ${prefix}_actual_${event.toLowerCase()} AFTER ${event} ON main.${identifier(table)} BEGIN UPDATE ${audit} SET invalid=invalid+1; ${count} END`,
  );
  return [...expected, update, ...invalid];
}
/** Only exact canonical definitions can account for a counter event. */
export async function proveDerivedCounterCatalog(
  tx: SqlExecutor,
  spec: DerivedCounter,
) {
  const expected = new Set(spec.events.map(e => stored(e.sql)));
  const optional = new Set((spec.optionalTriggers ?? []).map(stored));
  const known = new Set([
    ...counterTriggers(spec).map(stored),
    ...events.map(e => stored(auditTriggerSQL(spec.table, e))),
  ]);
  const catalog = await tx.execute(
    "SELECT 'main' AS schema,sql FROM main.sqlite_master WHERE type='trigger' UNION ALL SELECT 'temp' AS schema,sql FROM sqlite_temp_master WHERE type='trigger'",
  );
  const actual = new Set<string>();
  for (const { schema, sql } of catalog.rows) {
    if (typeof sql !== 'string') return false;
    if (expected.has(sql)) {
      if (schema !== 'main' || actual.has(sql)) return false;
      actual.add(sql);
    } else if (optional.has(sql)) {
      if (schema !== 'main') return false;
    } else if (known.has(sql)) {
      if (schema !== 'temp') return false;
    } else if (
      sql.toLowerCase().includes(spec.table.toLowerCase()) ||
      (/\bRAISE\b/i.test(sql) && /\b(?:IGNORE|FAIL)\b/i.test(sql))
    )
      return false;
  }
  return actual.size === expected.size;
}
export async function armDerivedCounter(run: Run, spec: DerivedCounter) {
  const columns = requiredCounters(spec);
  await run(
    `CREATE TEMP TABLE IF NOT EXISTS ${spec.audit} (${columns.map(name => `${name} INTEGER NOT NULL`).join(',')})`,
  );
  await run(
    `INSERT INTO temp.${spec.audit} SELECT ${columns.map(() => 0).join(',')} WHERE NOT EXISTS(SELECT 1 FROM temp.${spec.audit})`,
  );
  await run(`UPDATE temp.${meta} SET accounted=accounted+changes()+1`);
  for (const sql of counterTriggers(spec)) await run(sql);
}
export async function sampleDerivedCounter(
  tx: SqlExecutor,
  spec: DerivedCounter,
) {
  const fields = requiredCounters(spec);
  const { rows } = await tx.execute(
    `SELECT ${fields.join(',')} FROM temp.${spec.audit}`,
  );
  const row = rows[0];
  if (rows.length !== 1 || !row) return;
  const values = fields.map(name => row[name]);
  if (!values.every(sameCounter)) return;
  return values;
}
export async function derivedCounterCurrent(
  tx: SqlExecutor,
  spec: DerivedCounter,
  initial: readonly number[],
) {
  const now = await sampleDerivedCounter(tx, spec);
  if (!now || now.length !== initial.length || now.at(-1) !== initial.at(-1))
    return false;
  for (let i = 0; i < now.length - 1; i += 2) {
    const e = now[i]!,
      a = now[i + 1]!,
      oldE = initial[i]!,
      oldA = initial[i + 1]!;
    if (e < oldE || a < oldA || e - oldE !== a - oldA) return false;
  }
  return true;
}
