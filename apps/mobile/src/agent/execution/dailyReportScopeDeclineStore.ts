import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { SettingsConsentIdentity } from './settingsConsentGrant';

const DECLINE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS daily_report_scope_declines (
  identity_key TEXT PRIMARY KEY NOT NULL,
  declined_at TEXT NOT NULL
)`;

/** Installs the one-time Daily Summary scope decline table during startup. */
export async function setupDailyReportScopeDeclines(tx: SqlExecutor) {
  await tx.execute(DECLINE_TABLE_SQL);
}

/** Persists a one-time decline bound to the exact consent grant identity.
 * Changing account, model, or grant generation yields a new key. */
export function createDailyReportScopeDeclineStore(database: SqlDatabase) {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= setupDailyReportScopeDeclines(database).catch(error => {
      ready = undefined;
      throw error;
    }));
  const key = (identity: SettingsConsentIdentity) => stableJson(identity);
  return {
    async isDeclined(identity: SettingsConsentIdentity): Promise<boolean> {
      await ensure();
      const result = await database.execute(
        'SELECT 1 FROM daily_report_scope_declines WHERE identity_key = ? LIMIT 1',
        [key(identity)],
      );
      return result.rows.length > 0;
    },
    async recordDecline(identity: SettingsConsentIdentity): Promise<void> {
      await ensure();
      await database.execute(
        'INSERT OR REPLACE INTO daily_report_scope_declines (identity_key, declined_at) VALUES (?, ?)',
        [key(identity), new Date().toISOString()],
      );
    },
  };
}
