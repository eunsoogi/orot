import { usableSourceEvidence } from '../usableSourceEvidence';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import {
  scopedPriorEventRows,
  type ScopedRowPredicate,
} from './scopedMutationSql';

type MarkerTable = Readonly<{
  table: string;
  columns: readonly string[];
  keys: readonly string[];
  source: string;
  kind?: string;
}>;
const stale: MarkerTable = {
  table: 'transcript_artifact_staleness',
  columns: ['artifact_kind', 'artifact_id', 'current_segment_id'],
  keys: ['artifact_kind', 'artifact_id', 'current_segment_id'],
  source: 'artifact_id',
  kind: 'artifact_kind',
};
const markers: readonly MarkerTable[] = [
  stale,
  ...['source_deletion_tombstones', 'agent_memory_removed_sources'].map(
    table => ({
      table,
      columns: ['source_id'],
      keys: ['source_id'],
      source: 'source_id',
    }),
  ),
  {
    table: 'typed_deletion_markers',
    columns: ['marker_table', 'source_id', 'kind'],
    keys: ['marker_table', 'source_id', 'kind'],
    source: 'source_id',
  },
];
const symptom: MarkerTable = {
  table: 'legacy_symptom_deleted',
  columns: ['id'],
  keys: ['id'],
  source: 'id',
};

/** The changed table is reconstructed only for affected typed source IDs.
 * Compare full actual stock read visibility, including all independent
 * markers, not the mere existence/change of one marker's metadata.
 * A canonical workout dependency explicitly uses the stock suppression
 * rule's staleness-only gate rather than the direct record's visibility. */
export function scopedRecordMarkerPredicates(
  rows: readonly ScopedRowPredicate[],
): readonly ScopedRowPredicate[] {
  const result: ScopedRowPredicate[] = [];
  for (const row of rows.filter(entry => entry.recordKind !== undefined)) {
    const kind = row.recordKind!;
    if (!/^[a-z_]+$/.test(kind) || !/^[a-z_]+$/.test(row.table))
      throw new Error('Invalid typed marker scope.');
    const mode = row.markerVisibility ?? 'stock';
    const tables =
      mode === 'staleness-only'
        ? [stale]
        : kind === 'symptom_entry'
          ? [
              ...markers.filter(table => mode !== 'source' || table !== stale),
              symptom,
            ]
          : markers.filter(table => mode !== 'source' || table !== stale);
    const visibility =
      mode === 'staleness-only'
        ? `NOT EXISTS (SELECT 1 FROM transcript_artifact_staleness stale WHERE stale.artifact_kind='${kind}' AND stale.artifact_id=scope_row.id)`
        : mode === 'source'
          ? ('1=1 ' + usableSourceEvidence(kind)).replace(
              /\br\./g,
              'scope_row.',
            )
          : currentEvidenceCondition(kind).replace(/\br\./g, 'scope_row.');
    for (const table of tables) {
      const changed = (
        oldAlias: string,
        newAlias: string | undefined,
        bind: (index: number) => string,
      ) => {
        const fields = [table.source, ...(table.kind ? [table.kind] : [])];
        const key = (alias: string, event: string) =>
          fields
            .map(column => alias + '.' + column + ' IS ' + event + '.' + column)
            .join(' AND ');
        const prior = scopedPriorEventRows({
          table: table.table,
          columns: table.columns,
          keys: table.keys,
          oldAlias,
          newAlias,
          affected: alias =>
            key(alias, oldAlias) +
            (newAlias ? ' OR ' + key(alias, newAlias) : ''),
        });
        const select = (alias: string) =>
          'SELECT ' + fields.map(column => alias + '.' + column).join(',');
        const affected =
          select(oldAlias) + (newAlias ? ' UNION ' + select(newAlias) : '');
        // Exact FROM relation replacement preserves marker_table string literals.
        const priorVisibility = visibility.replaceAll(
          'FROM ' + table.table + ' ',
          'FROM prior_marker ',
        );
        if (priorVisibility === visibility)
          throw new Error('Marker dependency has no stock visibility gate.');
        return (
          'EXISTS (WITH prior_marker(' +
          table.columns.join(',') +
          ') AS (' +
          prior +
          '), affected(source_id' +
          (table.kind ? ',record_kind' : '') +
          ') AS (' +
          affected +
          ') SELECT 1 FROM affected event JOIN main.' +
          row.table +
          ' scope_row ON scope_row.id=event.source_id WHERE ' +
          (table.kind ? "event.record_kind='" + kind + "' AND " : '') +
          'coalesce((' +
          row.potential('scope_row', bind) +
          '),1) AND ((' +
          priorVisibility +
          ') IS NOT (' +
          visibility +
          ')))'
        );
      };
      const matches = (alias: string, bind: (index: number) => string) =>
        changed(alias, undefined, bind);
      result.push({
        table: table.table,
        parameters: row.parameters,
        matches,
        potential: matches,
        updates: (oldAlias, newAlias, bind) =>
          changed(oldAlias, newAlias, bind),
      });
    }
  }
  return result;
}
