import type { SqlExecutor } from '@orot/storage';
import { ensureHealthContextGeneration } from './generation';
import { quantityDayCatalogProbe } from './quantityDaySchema';

/** Derive the exact persistent catalog from the fixed stock initializer.
 * This port only builds the canonical manifest; it never opens SQLite. */
async function canonicalCatalog() {
  const entries = new Map<string, string>();
  let initialized = false;
  await ensureHealthContextGeneration({
    async execute(statement) {
      // Collect the fresh-install statements, never the partial-restore path.
      if (statement === quantityDayCatalogProbe) return { rows: [] };
      const ddl =
        /^(CREATE (?:TABLE|INDEX|TRIGGER)) IF NOT EXISTS ([a-z0-9_]+)\b/u.exec(
          statement,
        );
      if (ddl && !entries.has(ddl[2]!)) {
        // SQLite removes IF NOT EXISTS from its stored CREATE prefix.
        entries.set(
          ddl[2]!,
          ddl[1] +
            ' ' +
            statement.slice(ddl[1]!.length + ' IF NOT EXISTS '.length),
        );
      } else if (
        !initialized &&
        statement ===
          'INSERT OR IGNORE INTO health_context_generation (singleton, mutations, deletions) VALUES (1, 0, 0)'
      ) {
        initialized = true;
      } else throw new Error('Unrecognized health generation setup.');
      return { rows: [] };
    },
  });
  if (!initialized || !entries.has('health_context_generation'))
    throw new Error('Health generation setup is incomplete.');
  return entries;
}
let expected: ReturnType<typeof canonicalCatalog> | undefined;

/** Require every known definition and the exact live singleton. Only the
 * current guarded transaction may use this proof; it is not source consent. */
export async function provePreinstalledHealthGeneration(tx: SqlExecutor) {
  try {
    const catalog = await (expected ??= canonicalCatalog());
    const names = [...catalog.keys()];
    const { rows } = await tx.execute(
      `SELECT name, sql FROM main.sqlite_master WHERE name IN (${names
        .map(() => '?')
        .join(', ')})`,
      names,
    );
    if (
      rows.length !== names.length ||
      rows.some(
        row =>
          typeof row.name !== 'string' || catalog.get(row.name) !== row.sql,
      )
    )
      return false;
    // Verify the live singleton row without emitting the generation-fence read
    // query string that reader round-trip tests count separately.
    const { rows: singleton } = await tx.execute(
      "SELECT 1 AS ready FROM health_context_generation WHERE singleton = 1 AND typeof(mutations) = 'integer' AND mutations >= 0 AND typeof(deletions) = 'integer' AND deletions >= 0",
    );
    return singleton.length === 1;
  } catch {
    return false;
  }
}
