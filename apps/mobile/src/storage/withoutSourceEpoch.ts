import type { SqlExecutor } from '@orot/storage';

/** Earlier builds stored the source counter of each waiting answer beside it.
 * Rebuild such a table without that column and keep every waiting answer. The
 * caller creates the triggers of the table afterwards. */
export async function installWithoutSourceEpoch(
  sql: SqlExecutor,
  table: 'conversation_cold_resumes' | 'conversation_action_recovery',
  definition: string,
) {
  await sql.execute(`CREATE TABLE IF NOT EXISTS ${table} (${definition})`);
  const columns = (await sql.execute(`PRAGMA table_info(${table})`)).rows.map(
    column => String(column.name),
  );
  if (!columns.includes('epoch')) return;
  const kept = columns.filter(name => name !== 'epoch');
  const { rows } = await sql.execute(`SELECT ${kept.join(', ')} FROM ${table}`);
  await sql.execute(`DROP TABLE ${table}`);
  await sql.execute(`CREATE TABLE ${table} (${definition})`);
  for (const row of rows)
    await sql.execute(
      `INSERT INTO ${table} (${kept.join(', ')}) VALUES (${kept.map(() => '?').join(', ')})`,
      kept.map(name => row[name]),
    );
}
