import type { RecordKind } from '@orot/storage';
import type { ScopedMutationRule } from '../../storage/scopedRecordMutationWitness';

export type ScopedMutationScalar = string | number | boolean | null;
export type ScopedSqlPredicate = (
  alias: string,
  bind: (index: number) => string,
) => string;
export type ScopedSqlUpdatePredicate = (
  oldAlias: string,
  newAlias: string,
  bind: (index: number) => string,
) => string;
export type ScopedRowPredicate = Readonly<{
  table: string;
  recordKind?: RecordKind;
  markerVisibility?: 'stock' | 'source' | 'staleness-only';
  parameters: readonly ScopedMutationScalar[];
  matches: ScopedSqlPredicate;
  potential: ScopedSqlPredicate;
  membership?: readonly ScopedSqlPredicate[];
  updates?: ScopedSqlUpdatePredicate;
}>;

/** Substitute only SQLite positional slots in trusted stock SQL, not quoted
 * string/identifier contents. Bind expressions remain native TEMP values. */
export function bindScopedSqlParameters(
  sql: string,
  bind: (index: number) => string,
) {
  let next = 0;
  return sql.replace(
    /'(?:''|[^'])*'|"(?:""|[^"])*"|\x60(?:\x60\x60|[^\x60])*\x60|\[[^\]]*\]|\?(\d*)/g,
    (token, number: string | undefined) => {
      if (number === undefined) return token;
      const index = number ? Number(number) - 1 : next;
      if (!Number.isSafeInteger(index) || index < 0)
        throw new Error('Invalid scoped SQL slot.');
      next = Math.max(next, index + 1);
      return bind(index);
    },
  );
}

export const scopedRecordColumns = [
  'id',
  'effective_at',
  'recorded_at',
  'ingested_at',
  'payload_json',
] as const;

/** A one-row relation for the actual OLD/NEW event or conflict row. */
export function scopedPhysicalRowSource(
  alias: string,
  columns: readonly string[] = scopedRecordColumns,
) {
  if (
    !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(alias) ||
    !columns.length ||
    new Set(columns).size !== columns.length ||
    columns.some(column => !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(column))
  )
    throw new Error('Invalid physical scope columns.');
  return (
    '(SELECT ' +
    columns.map(column => alias + '.' + column + ' AS ' + column).join(', ') +
    ')'
  );
}

export { scopedPriorEventRows } from './scopedPriorEventRows';

/** Stock membership query supplies a specific local physical row relation.
 * No provider SQL or source contents are stored in rule metadata. */
export function scopedRowPredicate(input: {
  table: string;
  recordKind?: RecordKind;
  markerVisibility?: ScopedRowPredicate['markerVisibility'];
  parameters: readonly ScopedMutationScalar[];
  columns?: readonly string[];
  /** Explicit exact custom projection; default physical record is complete. */
  exactProjection?: true;
  query(rowSource: string, includeCurrent: boolean): string;
}): ScopedRowPredicate {
  const columns = input.columns ?? scopedRecordColumns;
  const predicate =
    (includeCurrent: boolean): ScopedSqlPredicate =>
    (alias, bind) => {
      const relation = scopedPhysicalRowSource(alias, columns);
      const sql =
        'EXISTS (' +
        bindScopedSqlParameters(input.query(relation, includeCurrent), bind) +
        ')';
      return columns.includes('payload_json')
        ? 'CASE WHEN json_valid(' +
            alias +
            '.payload_json) THEN ' +
            sql +
            ' ELSE NULL END'
        : sql;
    };
  const matches = predicate(true);
  const exact = input.columns === undefined || input.exactProjection === true;
  return {
    table: input.table,
    recordKind: input.recordKind,
    markerVisibility: input.markerVisibility,
    parameters: input.parameters,
    matches,
    potential: predicate(false),
    ...(exact
      ? {
          updates: (
            oldAlias: string,
            newAlias: string,
            bind: (index: number) => string,
          ) =>
            '(' +
            columns
              .map(
                column =>
                  oldAlias +
                  '.' +
                  column +
                  ' IS NOT ' +
                  newAlias +
                  '.' +
                  column,
              )
              .join(' OR ') +
            ') AND ((' +
            matches(oldAlias, bind) +
            ') OR (' +
            matches(newAlias, bind) +
            '))',
        }
      : {}),
  };
}

/** Unknown tables stay unknown. Existing typed row and marker rules compose
 * as one native rule per table, retaining distinct group membership flags. */
export function composeScopedMutationRules(
  predicates: readonly ScopedRowPredicate[],
  irrelevant: readonly string[] = [],
): readonly ScopedMutationRule[] {
  const byTable = new Map<string, ScopedRowPredicate[]>();
  for (const predicate of predicates) {
    const entries = byTable.get(predicate.table) ?? [];
    entries.push(predicate);
    byTable.set(predicate.table, entries);
  }
  const rules: ScopedMutationRule[] = [];
  for (const [table, groups] of byTable) {
    let offset = 0;
    const parameters: ScopedMutationScalar[] = [];
    const membership: ScopedSqlPredicate[] = [];
    const updates: ScopedSqlUpdatePredicate[] = [];
    const members = groups.map(group => {
      const start = offset;
      offset += group.parameters.length;
      parameters.push(...group.parameters);
      const bound = (bind: (index: number) => string) => (index: number) => {
        if (index < 0 || index >= group.parameters.length)
          throw new Error('Scoped group binding escaped.');
        return bind(start + index);
      };
      const wrap =
        (predicate: ScopedSqlPredicate): ScopedSqlPredicate =>
        (alias, bind) =>
          predicate(alias, bound(bind));
      updates.push((oldAlias, newAlias, bind) =>
        group.updates
          ? group.updates(oldAlias, newAlias, bound(bind))
          : '(' +
            wrap(group.matches)(oldAlias, bind) +
            ') OR (' +
            wrap(group.matches)(newAlias, bind) +
            ')',
      );
      membership.push(...(group.membership ?? []).map(wrap));
      return wrap(group.matches);
    });
    rules.push({
      table,
      kind: 'relevant',
      parameters,
      matches: (alias, bind) =>
        members.map(member => '(' + member(alias, bind) + ')').join(' OR '),
      ...(membership.length ? { membership } : {}),
      updates: (oldAlias, newAlias, bind) =>
        updates
          .map(update => '(' + update(oldAlias, newAlias, bind) + ')')
          .join(' OR '),
    });
  }
  for (const table of new Set(irrelevant)) {
    if (byTable.has(table))
      throw new Error('Relevant table cannot be ignored.');
    rules.push({ table, kind: 'irrelevant' });
  }
  return rules;
}
