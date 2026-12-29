import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { privacyNoticeVersion } from '../privacy/privacyNoticeVersion';

/**
 * The two rows of the unified consent settings. No transfer happens while the overseas
 * row is unselected. Selecting it is not enough either: every transfer still needs its
 * own scoped grant. The policy row is an acknowledgment and allows nothing.
 */
export interface UnifiedConsentChoices {
  readonly privacyPolicy: boolean;
  readonly overseasTransfer: boolean;
}

export const noUnifiedConsentChoices: UnifiedConsentChoices = {
  privacyPolicy: false,
  overseasTransfer: false,
};

export interface UnifiedConsentChoicesStore {
  read(): Promise<UnifiedConsentChoices>;
  choose(choice: Partial<UnifiedConsentChoices>): Promise<void>;
}

const listeners = new Set<() => void>();
/** Runs after every saved choice, so each surface that shows one can read it again. */
export function subscribeUnifiedConsentChoices(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Installed at startup; no row means that nothing was selected. */
export async function setupUnifiedConsentChoices(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS unified_consent_choices (' +
      'singleton INTEGER PRIMARY KEY CHECK (singleton = 1), ' +
      'notice_version TEXT NOT NULL, ' +
      'privacy_policy INTEGER NOT NULL CHECK (privacy_policy IN (0, 1)), ' +
      'overseas_transfer INTEGER NOT NULL CHECK (overseas_transfer IN (0, 1)))',
  );
}

async function readChoices(
  tx: SqlExecutor,
  version: string,
): Promise<UnifiedConsentChoices> {
  const row = (
    await tx.execute(
      'SELECT privacy_policy, overseas_transfer FROM unified_consent_choices ' +
        'WHERE singleton = 1 AND notice_version = ?',
      [version],
    )
  ).rows[0];
  return row
    ? {
        privacyPolicy: row.privacy_policy === 1,
        overseasTransfer: row.overseas_transfer === 1,
      }
    : noUnifiedConsentChoices;
}

export function createUnifiedConsentChoicesStore(
  database: SqlDatabase,
  version = privacyNoticeVersion,
): UnifiedConsentChoicesStore {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= database.transaction(setupUnifiedConsentChoices).catch(error => {
      ready = undefined;
      throw error;
    }));
  return {
    async read() {
      await ensure();
      let choices = noUnifiedConsentChoices;
      // Reads are queued with writes, like the consent receipts.
      await database.transaction(async tx => {
        choices = await readChoices(tx, version);
      });
      return choices;
    },
    async choose(choice) {
      await ensure();
      await database.transaction(async tx => {
        const next = { ...(await readChoices(tx, version)), ...choice };
        await tx.execute(
          'INSERT OR REPLACE INTO unified_consent_choices ' +
            '(singleton, notice_version, privacy_policy, overseas_transfer) ' +
            'VALUES (1, ?, ?, ?)',
          [version, next.privacyPolicy ? 1 : 0, next.overseasTransfer ? 1 : 0],
        );
      });
      for (const listener of [...listeners]) listener();
    },
  };
}

let store: Promise<UnifiedConsentChoicesStore> | undefined;
const load = () =>
  (store ??= import('./secureDatabase')
    .then(module => module.openLocalAgentMemoryDatabase())
    .then(database => createUnifiedConsentChoicesStore(database))
    .catch(error => {
      store = undefined;
      throw error;
    }));

/** The choices bound to the app's encrypted database. */
export const unifiedConsentChoicesStore: UnifiedConsentChoicesStore = {
  read: async () => (await load()).read(),
  choose: async choice => (await load()).choose(choice),
};
