import { EMBEDDING_MODELS_TABLE } from './ragEmbeddingModel';
import {
  EMBEDDING_SOURCES_TABLE,
  EMBEDDINGS_TABLE,
} from './ragEmbeddingSchemaShape';
import { VECTOR_REVISIONS_TABLE } from './ragVectorStoreRevision';

const indexTables = [
  EMBEDDING_MODELS_TABLE,
  EMBEDDING_SOURCES_TABLE,
  EMBEDDINGS_TABLE,
  VECTOR_REVISIONS_TABLE,
].join('|');
const queryTable = 'temp\\.rag_fts_query_\\d+';
const derivedOnly = new RegExp(
  '^(?:' +
    [
      `INSERT (?:OR IGNORE )?INTO (?:${indexTables}|${queryTable}) `,
      `DELETE FROM (?:${indexTables})(?: |$)`,
      'CREATE (?:TABLE|INDEX) IF NOT EXISTS rag_\\w+ ',
      `CREATE VIRTUAL TABLE ${queryTable} `,
      `DROP TABLE IF EXISTS ${queryTable}$`,
    ].join('|') +
    ')',
);

/** Statements that only build the local search index or its temporary query
 * table from records that were already read. They never change a record. Any
 * other statement, a removal marker included, counts as a possible change. */
export function writesOnlySearchIndex(sql: string): boolean {
  return !sql.includes(';') && derivedOnly.test(sql);
}
