import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { privacyNoticeVersion } from '../privacy/privacyNoticeVersion';

/**
 * No transfer happens while the overseas consent is unselected. Selecting it is not
 * enough either: every transfer still needs its own scoped grant.
 */
export interface UnifiedConsentChoices {
  readonly overseasTransfer: boolean;
}

export const noUnifiedConsentChoices: UnifiedConsentChoices = {
  overseasTransfer: false,
};

export interface UnifiedConsentChoicesStore {
  read(): Promise<UnifiedConsentChoices>;
  choose(choice: UnifiedConsentChoices): Promise<void>;
}

const listeners = new Set<() => void>();
/** Runs after every saved choice, so each surface that shows one can read it again. */
export function subscribeUnifiedConsentChoices(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Installed at startup; no row means that nothing was selected. `privacy_policy` is
 * left from an earlier version: nothing reads it, and a stored value is not changed. */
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
      'SELECT overseas_transfer FROM unified_consent_choices ' +
        'WHERE singleton = 1 AND notice_version = ?',
      [version],
    )
  ).rows[0];
  return row
    ? { overseasTransfer: row.overseas_transfer === 1 }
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
    async choose({ overseasTransfer }) {
      await ensure();
      await database.transaction(async tx => {
        await tx.execute(
          'INSERT INTO unified_consent_choices ' +
            '(singleton, notice_version, privacy_policy, overseas_transfer) ' +
            'VALUES (1, ?, 0, ?) ON CONFLICT (singleton) DO UPDATE SET ' +
            'notice_version = excluded.notice_version, ' +
            'overseas_transfer = excluded.overseas_transfer',
          [version, overseasTransfer ? 1 : 0],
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
