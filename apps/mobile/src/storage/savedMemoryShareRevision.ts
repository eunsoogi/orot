import type { SqlExecutor } from '@orot/storage';

const witness = 'saved_memory_share_revision';
const table = 'manual_history_entries';

/** A random, connection-local stamp survives only on the original primary.
 * Change it in the writer's transaction, even for byte-identical replacements
 * and changes to an earlier correction. No IDs or private text are retained. */
export async function installSavedMemoryShareRevision(sql: SqlExecutor) {
  await sql.execute(`CREATE TEMP TABLE ${witness} (stamp TEXT NOT NULL)`);
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    await sql.execute(
      `CREATE TEMP TRIGGER ${witness}_${event} AFTER ${event} ON main.${table}
       BEGIN UPDATE ${witness} SET stamp=hex(randomblob(16)); END`,
    );
  }
  // Publish last. A partially initialized connection can never offer Share.
  await sql.execute(`INSERT INTO temp.${witness} VALUES (hex(randomblob(16)))`);
}

/** Bracket the stock list read with this stamp and the subsequent native
 * check. data_version also catches writes made outside this connection. */
export async function savedMemoryShareRevision(sql: SqlExecutor) {
  const { rows } = await sql.execute(
    `SELECT stamp || ':' || data_version AS revision
     FROM temp.${witness} CROSS JOIN pragma_data_version`,
  );
  const revision = rows[0]?.revision;
  return rows.length === 1 &&
    typeof revision === 'string' &&
    /^[A-F0-9]{32}:[0-9]{1,10}$/u.test(revision)
    ? revision
    : undefined;
}
