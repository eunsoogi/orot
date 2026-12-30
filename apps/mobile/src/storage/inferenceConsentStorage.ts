import { settingsConsentSlots } from './settingsConsentStorage';
import { settingsConsentAuthority } from './settingsConsentAuthority';
import { settingsConsentRepository } from './settingsConsentRepository';
import { mealMenuAutoAnalysisStore } from '../diet/mealMenuAutoAnalysisSetting';
import { unifiedConsentChoicesStore } from './unifiedConsentChoices';
import { writeMealRecordSharing } from '../agent/execution/mealRecordSharing';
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

/** Receipt rows contain SHA-256 values only, in the existing encrypted database. */
export function createInferenceConsentStorage(
  database: SqlDatabase,
): InferenceConsentReceipts {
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

let store: Promise<InferenceConsentReceipts> | undefined;
const load = () =>
  (store ??= import('./secureDatabase')
    .then(module => module.openLocalAgentMemoryDatabase())
    .then(createInferenceConsentStorage)
    .catch(error => {
      store = undefined;
      throw error;
    }));

export const inferenceConsentReceipts: InferenceConsentReceipts = {
  has: async digest => (await load()).has(digest),
  save: async (digest, valid, more) => (await load()).save(digest, valid, more),
  clear: async () => (await load()).clear(),
};

/**
 * Disable reuse before asynchronous deletion, including every active in-memory registry.
 * A failed step never holds back the others, because the stop in memory ends with this
 * process. The first failure is reported after all of them were tried.
 */
export async function resetInferenceConsentReceipts() {
  beginConsentReset();
  const failures: unknown[] = [];
  // Each step starts synchronously; even a synchronous owner failure is collected.
  const attempt = async (step: () => Promise<unknown>) => {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  };
  // The unselected row and the tombstones precede the cleanup. Either one alone keeps
  // a grant or receipt that could not be deleted from sending after a relaunch.
  await Promise.all([
    attempt(() =>
      unifiedConsentChoicesStore.choose({ overseasTransfer: false }),
    ),
    ...settingsConsentSlots.map(slot =>
      attempt(() => settingsConsentAuthority(slot).revoke()),
    ),
  ]);
  await attempt(async () => (await settingsConsentRepository()).clear());
  // Off before its receipts go: a consent given later never restarts sending by itself.
  await attempt(() => mealMenuAutoAnalysisStore.write(false));
  await attempt(() => writeMealRecordSharing(false));
  await attempt(() => inferenceConsentReceipts.clear());
  if (failures.length) throw failures[0];
  finishConsentReset();
}
