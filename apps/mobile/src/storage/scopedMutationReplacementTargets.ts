import type { SqlExecutor } from '@orot/storage';

/** This is only an unsupported native control check, never source scope
 * inference. Stock trigger DDL uses simple unquoted REPLACE targets. Any
 * other shape stays potentially unsafe rather than guessing its target. */
export async function potentialReplacementTargets(tx: SqlExecutor) {
  const targets = new Set<string>();
  const { rows } = await tx.execute(
    "SELECT sql FROM main.sqlite_master WHERE type='trigger' UNION ALL SELECT sql FROM sqlite_temp_master WHERE type='trigger'",
  );
  for (const row of rows) {
    if (typeof row.sql !== 'string') return;
    const rest = row.sql.replace(
      /\b(?:UPDATE\s+OR\s+REPLACE|REPLACE\s+INTO)\s+([a-zA-Z_][a-zA-Z_0-9]*)(?=\s|\()/gi,
      (_statement, target: string) => {
        targets.add(target.toLowerCase());
        return '';
      },
    );
    if (/\bREPLACE\b/i.test(rest)) return;
  }
  return targets;
}
