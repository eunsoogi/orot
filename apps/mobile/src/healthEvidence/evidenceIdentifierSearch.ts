import { STORAGE_TABLES } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { checkHealthEvidenceAbort } from './localEvidenceQueries';

/**
 * Exact substring lookup without testing a long payload against every stored ID.
 * Large tables probe their primary-key index with text substrings of stored ID
 * byte lengths. Byte slices avoid repeatedly scanning a long Unicode prefix for
 * every position; casting each slice back to text retains exact ID index probes.
 * Spaces, punctuation, Unicode and overlapping IDs retain instr semantics.
 * Table names come only from the fixed storage registry.
 */
function identifiersInTable(table: string): string {
  // Apply only to the high-volume observations table. BINARY endpoints
  // with the same literal prefix prove every TEXT primary key is between
  // them; the indexed equality in the stock lookup cannot match BLOB IDs.
  // Density only selects a query plan. It never authorizes a redaction skip.
  const maySharePrefix = table === STORAGE_TABLES.health_observation.table;
  const payload = '(SELECT bytes FROM identifier_payload)';
  const payloadSize = '(SELECT size FROM identifier_payload)';
  const payloadText = '(SELECT text FROM identifier_payload)';
  const lookup = (
    positions: string,
  ) => `lengths CROSS JOIN ${positions} CROSS JOIN ${table} r
        ON r.id = CAST(substr(${payload}, ${positions}.position, lengths.size) AS TEXT)
       WHERE ${positions}.position + lengths.size - 1 <= ${payloadSize}`;
  // Match the fresh and v5-rebuilt storage table definitions. A custom
  // collation or a TEMP shadow (whose name resolves case-insensitively)
  // must keep the original equality lookup.
  const columns =
    '(id TEXT PRIMARY KEY NOT NULL, effective_at TEXT NOT NULL, recorded_at TEXT, ' +
    'ingested_at TEXT NOT NULL, payload_json TEXT NOT NULL CHECK (json_valid(payload_json)))';
  // A single outlier used to force a full probe for every length and byte.
  // Collect up to 16 distinct four-byte starts plus one overflow witness.
  // Only the canonical BINARY table can use this proof. Short keys or overflow
  // keep the exhaustive plan. Scan positions once, never group hits by prefix:
  // changing first-match order would change the redaction aliases.
  const prefixPlan = maySharePrefix
    ? `, bounds AS MATERIALIZED (
        SELECT (SELECT substr(CAST(id AS BLOB), 1, 4) FROM ${table}
                 WHERE typeof(id) = 'text' ORDER BY id COLLATE BINARY LIMIT 1) AS first,
               (SELECT substr(CAST(id AS BLOB), 1, 4) FROM ${table}
                 WHERE typeof(id) = 'text' ORDER BY id COLLATE BINARY DESC LIMIT 1) AS last
        FROM cardinality WHERE total > 1024
          AND NOT EXISTS (SELECT 1 FROM temp.sqlite_schema WHERE lower(name) = '${table}')
          AND EXISTS (SELECT 1 FROM main.sqlite_schema WHERE type = 'table' AND name = '${table}'
            AND sql IN ('CREATE TABLE ${table} ${columns}', 'CREATE TABLE "${table}" ${columns}'))
      ), mixed_starts AS MATERIALIZED (
        SELECT DISTINCT substr(CAST(id AS BLOB), 1, 4) AS bytes
        FROM bounds CROSS JOIN ${table}
        WHERE first <> last AND typeof(id) = 'text'
        LIMIT 17
      ), sparse_prefix AS MATERIALIZED (
        SELECT first AS bytes FROM bounds
        WHERE first = last AND length(first) = 4
          AND CAST(first AS TEXT) GLOB '[A-Za-z][A-Za-z][A-Za-z][A-Za-z]'
          AND instr(${payloadText}, char(0)) = 0
          AND (${payloadSize} - length(CAST(replace(${payloadText},
            substr(CAST(first AS TEXT), 1, 1), '') AS BLOB))) <= ${payloadSize} / 4
        UNION ALL
        SELECT NULL FROM (SELECT count(*) AS total, min(length(bytes)) AS shortest FROM mixed_starts)
        WHERE total BETWEEN 2 AND 16 AND shortest = 4
          AND instr(${payloadText}, char(0)) = 0
      ), unfiltered AS MATERIALIZED (
        SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM sparse_prefix)
      ), filtered AS MATERIALIZED (
        SELECT position FROM sparse_prefix CROSS JOIN positions
        WHERE CASE WHEN sparse_prefix.bytes IS NULL
          THEN substr(${payload}, position, 4) IN (SELECT bytes FROM mixed_starts)
          ELSE substr(${payload}, position, 4) = sparse_prefix.bytes END
      )`
    : '';
  // Keep the unused search arm empty. The sparse branch retains the same
  // length-first/position-second lookup order for alias registration.
  return `SELECT id FROM (
      WITH RECURSIVE cardinality(total) AS MATERIALIZED (
        SELECT count(*) FROM ${table}
      ), positions(position) AS (
        SELECT 1 FROM cardinality WHERE total > 1024
        UNION ALL SELECT position + 1 FROM positions WHERE position < ${payloadSize}
      ), lengths AS MATERIALIZED (
        SELECT DISTINCT length(CAST(id AS BLOB)) AS size
        FROM cardinality CROSS JOIN ${table}
        WHERE total > 1024 AND length(CAST(id AS BLOB)) > 0
          AND length(CAST(id AS BLOB)) <= ${payloadSize}
      )${prefixPlan}
      SELECT id FROM cardinality CROSS JOIN ${table}
      WHERE total BETWEEN 1 AND 1024 AND instr(${payloadText}, id) > 0
      UNION ALL
      ${
        maySharePrefix
          ? `SELECT DISTINCT r.id FROM unfiltered CROSS JOIN ${lookup('positions')}
      UNION ALL
      SELECT DISTINCT r.id FROM sparse_prefix CROSS JOIN ${lookup('filtered')}`
          : `SELECT DISTINCT r.id FROM ${lookup('positions')}`
      }
    ) AS exact_identifier_candidates`;
}

const tableQueries = [
  ...Object.values(STORAGE_TABLES).map(({ table }) =>
    identifiersInTable(table),
  ),
  'SELECT id FROM manual_history_entries WHERE instr((SELECT text FROM identifier_payload), id) > 0',
];
const tablesPerRead = 4;

/** Keep the same exhaustive exact redaction on a bounded number of SELECT-only
 * bridge calls. Each compound statement covers independent fixed tables;
 * a cancelled batch never publishes a partial identifier set. */
export async function findEvidenceIdentifiers(
  database: SqlDatabase,
  text: string,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  if (!text) return [];
  const identifiers = new Set<string>();
  for (let offset = 0; offset < tableQueries.length; offset += tablesPerRead) {
    checkHealthEvidenceAbort(signal);
    const batch = tableQueries.slice(offset, offset + tablesPerRead);
    const { rows } = await database.execute(
      // Materialize one payload per SELECT-only batch rather than binding a
      // full copy for every occurrence crossing the native database interface.
      `SELECT id FROM (
        WITH identifier_input(text) AS MATERIALIZED (VALUES (?)),
        identifier_payload AS MATERIALIZED (
          SELECT text, CAST(text AS BLOB) AS bytes, length(CAST(text AS BLOB)) AS size
          FROM identifier_input
        )
        ${batch.join(' UNION ALL ')}
      )`,
      [text],
    );
    checkHealthEvidenceAbort(signal);
    for (const row of rows) {
      if (typeof row.id !== 'string')
        throw new Error('Invalid local evidence identifier.');
      identifiers.add(row.id);
    }
  }
  return [...identifiers];
}
