import type { SqlExecutor } from '@orot/storage';
import { periodRowReferences } from './conversationPeriodRemoval';
import {
  fallbackProvenance,
  periodRecordKinds,
  periodRecordingIndex,
  periodRemovalIndexDefinitions,
  singletonProvenance,
  singletonProvenanceValue,
} from './periodRemovalIndexes';
import { markerMatchesKind } from './typedDeletionMarkers';

/** JSON shape indexes prove all stored contributor JSON was parseable when the
 * index was built, and keep that constraint on later writes. If a restored
 * store has missing or non-stock definitions, retain the old trigger exactly. */
export async function indexedMarkerPeriodTables(tx: SqlExecutor) {
  const definitions = await tx.execute(
    "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND (name = ? OR name GLOB '*_period_singleton' OR name GLOB '*_period_fallback')",
    [periodRecordingIndex.name],
  );
  const trusted = new Set<string>();
  // The alias index also evaluates its JSON expression on every physical
  // insert/update; a restored database without that proof gets stock SQL.
  if (
    !definitions.rows.some(
      row =>
        row.name === periodRecordingIndex.name &&
        row.tbl_name === 'transcript_segments' &&
        row.sql === periodRecordingIndex.sql,
    )
  )
    return trusted;
  for (const table of Object.keys(periodRecordKinds)) {
    // SQLite strips IF NOT EXISTS; compare the exact definition used by the
    // index installer, including owning table, name, expression and predicate.
    if (
      periodRemovalIndexDefinitions(table).every(({ name, sql }) =>
        definitions.rows.some(
          row => row.name === name && row.tbl_name === table && row.sql === sql,
        ),
      )
    )
      trusted.add(table);
  }
  return trusted;
}

/** The three shapes in which a record can name a marked source. */
function markedRecordShapes(marker: string, markerTable: string, kind: string) {
  const qualify = (sql: string) =>
    sql.replaceAll('payload_json', 'h.payload_json');
  const direct = markerMatchesKind(markerTable, marker, `'${kind}'`);
  // The fast branch only accepts string values. Numeric/malformed or mixed
  // families keep their SQLite comparison behavior via the stock predicate.
  const aliases = `SELECT ${marker} AS identity
    UNION SELECT segment.id FROM transcript_segments segment
      WHERE json_extract(segment.payload_json, '$.recordingSourceId') = ${marker}
    UNION SELECT json_extract(segment.payload_json, '$.transcriptId') FROM transcript_segments segment
      WHERE json_extract(segment.payload_json, '$.recordingSourceId') = ${marker}
        AND json_type(segment.payload_json, '$.transcriptId') = 'text'`;
  return {
    direct,
    singleton: {
      from: (table: string) => `(${aliases}) roots CROSS JOIN ${table} h`,
      where: `${qualify(singletonProvenance)} AND ${qualify(singletonProvenanceValue)} = roots.identity`,
    },
    fallback: qualify(fallbackProvenance),
  };
}

/** Match typed IDs directly, use the existing expression index for canonical
 * singleton text provenance, and keep the exact original predicate for every
 * other shape. No cast or affinity change reaches the legacy path. */
export function markerPeriodContributorMatches(
  table: string,
  marker: string,
  markerTable: string,
  kind: string,
  contributor: string,
  indexed: boolean,
) {
  const stock = periodRowReferences(marker, markerTable, kind);
  if (!indexed)
    return `EXISTS (SELECT 1 FROM ${table} h WHERE ${stock} AND (${contributor}))`;
  const { direct, singleton, fallback } = markedRecordShapes(
    marker,
    markerTable,
    kind,
  );
  return `(
    EXISTS (SELECT 1 FROM ${table} h WHERE h.id = ${marker} AND ${direct} AND (${contributor}))
    OR EXISTS (SELECT 1 FROM ${singleton.from(table)}
      WHERE ${singleton.where} AND (${contributor}))
    OR EXISTS (SELECT 1 FROM ${table} h WHERE ${fallback}
      AND ${stock} AND (${contributor}))
  )`;
}

/** The same condition with the contributor written once. SQLite compiles every
 * trigger body again for each statement that can reach it, so its length counts. */
export function markedPeriodRecord(
  ...[table, marker, markerTable, kind, contributor, indexed]: Parameters<
    typeof markerPeriodContributorMatches
  >
) {
  const stock = periodRowReferences(marker, markerTable, kind);
  if (!indexed)
    return markerPeriodContributorMatches(
      ...([table, marker, markerTable, kind, contributor, false] as const),
    );
  const { direct, singleton, fallback } = markedRecordShapes(
    marker,
    markerTable,
    kind,
  );
  return `EXISTS (SELECT 1 FROM ${table} h WHERE h.id IN (
      SELECT ${marker} WHERE ${direct}
      UNION ALL SELECT h.id FROM ${singleton.from(table)} WHERE ${singleton.where}
      UNION ALL SELECT h.id FROM ${table} h WHERE ${fallback} AND ${stock}
    ) AND (${contributor}))`;
}
