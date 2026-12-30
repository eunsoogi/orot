import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { parseSettingsConsentGrant } from '../agent/execution/settingsConsentGrant';
import { setupSettingsConsentGrants } from './settingsConsentCommitReceipt';

/** A row means on, no row means off. A row with a generation was carried over from a
 * consent that the earlier switch wrote; it counts only if that consent still did. */
type StoredSharing = 'off' | 'on' | { readonly carriedFrom: string };

const table = 'meal_record_sharing';
const activeConversationGrant =
  "SELECT grant_json FROM settings_inference_grants WHERE slot = 'conversation' AND domain = 'model' AND state = 'active'";

/** Installed at startup. Only the first installation reads the stored consent: the
 * earlier switch had no record of its own besides that consent. */
export async function setupMealRecordSharing(tx: SqlExecutor) {
  const known = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table],
  );
  if (known.rows.length) return;
  await setupSettingsConsentGrants(tx);
  await tx.execute(
    `CREATE TABLE ${table} (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), carried_from TEXT)`,
  );
  const raw = (await tx.execute(activeConversationGrant)).rows[0]?.grant_json;
  if (typeof raw !== 'string') return;
  let grant: ReturnType<typeof parseSettingsConsentGrant> = null;
  try {
    grant = parseSettingsConsentGrant(JSON.parse(raw));
  } catch {
    // A damaged consent allows nothing, so the switch was not on.
  }
  if (
    grant?.permissions.some(row => row.dataCategories.includes('meal_records'))
  )
    await tx.execute(
      `INSERT INTO ${table} (singleton, carried_from) VALUES (1, ?)`,
      [grant.identity.authorityGeneration],
    );
}

export const turnOffMealRecordSharing = `DELETE FROM ${table}`;

export function createMealRecordSharingStore(database: SqlDatabase) {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= database.transaction(setupMealRecordSharing).catch(error => {
      ready = undefined;
      throw error;
    }));
  return {
    async read(): Promise<StoredSharing> {
      await ensure();
      let stored: StoredSharing = 'off';
      // Reads are queued with writes, like the consent receipts.
      await database.transaction(async tx => {
        const row = (await tx.execute(`SELECT carried_from FROM ${table}`))
          .rows[0];
        if (row)
          stored =
            typeof row.carried_from === 'string'
              ? { carriedFrom: row.carried_from }
              : 'on';
      });
      return stored;
    },
    async write(on: boolean, stillValid: () => boolean = () => true) {
      await ensure();
      await database.transaction(async tx => {
        if (!stillValid()) throw new Error('Meal record sharing changed');
        await tx.execute(
          on
            ? `INSERT OR REPLACE INTO ${table} (singleton) VALUES (1)`
            : turnOffMealRecordSharing,
        );
      });
    },
  };
}

type MealRecordSharingStore = ReturnType<typeof createMealRecordSharingStore>;
let store: Promise<MealRecordSharingStore> | undefined;
const load = () =>
  (store ??= import('./secureDatabase')
    .then(module => module.openLocalAgentMemoryDatabase())
    .then(createMealRecordSharingStore)
    .catch(error => {
      store = undefined;
      throw error;
    }));

/** The switch bound to the app's encrypted database. */
export const mealRecordSharingStore: MealRecordSharingStore = {
  read: async () => (await load()).read(),
  write: async (on, stillValid) => (await load()).write(on, stillValid),
};
