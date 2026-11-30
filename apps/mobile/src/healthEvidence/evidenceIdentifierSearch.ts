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
  // Scalar gates keep the unused scan/search arm empty.
  return `SELECT id FROM (
      WITH RECURSIVE cardinality(total) AS MATERIALIZED (
        SELECT count(*) FROM ${table}
      ), positions(position) AS (
        SELECT 1 FROM cardinality WHERE total > 1024
        UNION ALL SELECT position + 1 FROM positions WHERE position < (SELECT size FROM identifier_payload)
      ), lengths AS MATERIALIZED (
        SELECT DISTINCT length(CAST(id AS BLOB)) AS size
        FROM cardinality CROSS JOIN ${table}
        WHERE total > 1024 AND length(CAST(id AS BLOB)) > 0
          AND length(CAST(id AS BLOB)) <= (SELECT size FROM identifier_payload)
      )
      SELECT id FROM cardinality CROSS JOIN ${table}
      WHERE total BETWEEN 1 AND 1024 AND instr((SELECT text FROM identifier_payload), id) > 0
      UNION ALL
      SELECT DISTINCT r.id FROM lengths CROSS JOIN positions CROSS JOIN ${table} r
        ON r.id = CAST(substr((SELECT bytes FROM identifier_payload), positions.position, lengths.size) AS TEXT)
      WHERE positions.position + lengths.size - 1 <= (SELECT size FROM identifier_payload)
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
