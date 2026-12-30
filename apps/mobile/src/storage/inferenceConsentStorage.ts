import { settingsConsentSlots } from './settingsConsentStorage';
import { settingsConsentAuthority } from './settingsConsentAuthority';
import { settingsConsentRepository } from './settingsConsentRepository';
import { mealMenuAutoAnalysisStore } from '../diet/mealMenuAutoAnalysisSetting';
import { unifiedConsentChoicesStore } from './unifiedConsentChoices';
import {
  settleMealRecordSharing,
  writeMealRecordSharing,
} from '../agent/execution/mealRecordSharing';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { InferenceConsentReceipts } from '../agent/execution/rememberedInferenceConsent';
import {
  beginConsentReset,
  finishConsentReset,
} from '../agent/execution/consentRevision';

/** An empty table grants nothing. */
export async function setupInferenceConsentReceipts(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS inference_consent_receipts (digest TEXT PRIMARY KEY NOT NULL)',
  );
}

/** The receipts, with whether any transfer was agreed to at all. */
interface StoredInferenceConsentReceipts extends InferenceConsentReceipts {
  any(): Promise<boolean>;
}

/** Receipt rows contain SHA-256 values only, in the existing encrypted database. */
export function createInferenceConsentStorage(
  database: SqlDatabase,
): StoredInferenceConsentReceipts {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= database
      .transaction(setupInferenceConsentReceipts)
      .catch(error => {
        ready = undefined;
        throw error;
      }));
  const requireDigest = (digest: string) => {
    if (!/^[a-f0-9]{64}$/.test(digest))
      throw new Error('Invalid consent receipt');
  };
  return {
    async has(digest) {
      requireDigest(digest);
      await ensure();
      let found = false;
      // Queue reads with writes: the production connection otherwise exposes uncommitted rows.
      await database.transaction(async tx => {
        const result = await tx.execute(
          'SELECT digest FROM inference_consent_receipts WHERE digest = ? LIMIT 1',
          [digest],
        );
        found = result.rows.length === 1;
      });
      return found;
    },
    async any() {
      await ensure();
      let found = false;
      await database.transaction(async tx => {
        const result = await tx.execute(
          'SELECT digest FROM inference_consent_receipts LIMIT 1',
        );
        found = result.rows.length === 1;
      });
      return found;
    },
    async save(digest, stillValid, more = []) {
      const digests = [digest, ...more];
      digests.forEach(requireDigest);
      await ensure();
      await database.transaction(async tx => {
        if (!stillValid())
          throw new Error('Consent changed before persistence');
        for (const each of digests)
          await tx.execute(
            'INSERT OR IGNORE INTO inference_consent_receipts (digest) VALUES (?)',
            [each],
          );
        if (!stillValid())
          throw new Error('Consent changed during persistence');
      });
    },
    async clear() {
      await ensure();
      // Raw execute could join another transaction and later be rolled back after a successful reset.
      await database.transaction(async tx => {
        await tx.execute('DELETE FROM inference_consent_receipts');
      });
    },
  };
}

let store: Promise<StoredInferenceConsentReceipts> | undefined;
const load = () =>
  (store ??= import('./secureDatabase')
    .then(module => module.openLocalAgentMemoryDatabase())
    .then(createInferenceConsentStorage)
    .catch(error => {
      store = undefined;
      throw error;
    }));

export const inferenceConsentReceipts: StoredInferenceConsentReceipts = {
  any: async () => (await load()).any(),
  has: async digest => (await load()).has(digest),
  save: async (digest, valid, more) => (await load()).save(digest, valid, more),
  clear: async () => (await load()).clear(),
};

/** Each step is tried, also after another one failed; the first failure is reported. */
function collectFailures() {
  const failures: unknown[] = [];
  return {
    // Each step starts synchronously; even a synchronous owner failure is collected.
    async attempt(step: () => unknown) {
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    },
    report() {
      if (failures.length) throw failures[0];
    },
  };
}

/**
 * Withdraws every stored transfer consent, for external AI and for external search. The
 * overseas choice is a consent of its own and stays as it is.
 * Disable reuse before asynchronous deletion, including every active in-memory registry.
 * A failed step never holds back the others, because the stop in memory ends with this
 * process.
 */
export async function resetInferenceConsentReceipts() {
  beginConsentReset('transfers');
  const { attempt, report } = collectFailures();
  // The tombstones precede the cleanup. They keep a grant that could not be deleted
  // from sending after a relaunch.
  await Promise.all(
    settingsConsentSlots.map(slot =>
      attempt(() => settingsConsentAuthority(slot).revoke()),
    ),
  );
  await attempt(async () => (await settingsConsentRepository()).clear());
  // Off before its receipts go: a consent given later never restarts sending by itself.
  await attempt(() => mealMenuAutoAnalysisStore.write(false));
  await attempt(() => writeMealRecordSharing(false));
  await attempt(() => inferenceConsentReceipts.clear());
  report();
  finishConsentReset('transfers');
}

/**
 * Withdraws the overseas choice alone. The transfer consents and the two meal switches stay
 * stored, and send nothing: every send asks for this choice as well. Work that runs with an
 * approval stops at once, as at a withdrawal of the transfer consents.
 */
export async function withdrawOverseasTransfer() {
  beginConsentReset('overseas');
  const { attempt, report } = collectFailures();
  for (const slot of settingsConsentSlots)
    attempt(() => settingsConsentAuthority(slot).interrupt());
  // A switch value carried from an earlier version is told from the choices stored until now.
  await settleMealRecordSharing().catch(() => undefined);
  await attempt(() =>
    unifiedConsentChoicesStore.choose({ overseasTransfer: false }),
  );
  report();
  finishConsentReset('overseas');
}
