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
import {
  InferenceConsentReceiptsNotStored,
  type InferenceConsentReceipts,
} from '../agent/execution/rememberedInferenceConsent';
import { acquireIndependentReadEpoch } from './protectedReadLease';
import { withdrawalMarks, withdrawalUnfinished } from './withdrawalMarks';
import {
  beginConsentReset,
  finishConsentReset,
  type ConsentWithdrawal,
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
  isCurrentDatabase?: (owner: SqlDatabase) => boolean,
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
    async save(digest, stillValid, more = [], proveMissing) {
      const digests = [digest, ...more];
      digests.forEach(requireDigest);
      await ensure();
      let insertionFailed = false;
      try {
        await database.transaction(async tx => {
          if (!stillValid())
            throw new Error('Consent changed before persistence');
          for (const each of digests) {
            try {
              await tx.execute(
                'INSERT OR IGNORE INTO inference_consent_receipts (digest) VALUES (?)',
                [each],
              );
            } catch (error) {
              insertionFailed = true;
              throw error;
            }
          }
          if (!stillValid())
            throw new Error('Consent changed during persistence');
        });
      } catch (error) {
        // A commit/bridge error is not proof of an absent receipt. Even after an
        // insertion fails, the exact protected owner must already be settled.
        const proofCurrent = () =>
          stillValid() && isCurrentDatabase?.(database) === true;
        if (proveMissing && insertionFailed && proofCurrent()) {
          const lease = acquireIndependentReadEpoch(database);
          if (lease) {
            let absent = false;
            try {
              await database.transaction(async tx => {
                const result = await tx.execute(
                  `SELECT digest FROM inference_consent_receipts WHERE digest IN (${digests.map(() => '?').join(',')}) LIMIT 1`,
                  digests,
                );
                absent = result.rows.length === 0;
              });
              absent &&= lease.current() && proofCurrent();
            } catch {
              absent = false;
            } finally {
              lease.dispose();
            }
            if (absent)
              throw new InferenceConsentReceiptsNotStored(proofCurrent);
          }
        }
        throw error;
      }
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
    .then(async module =>
      createInferenceConsentStorage(
        await module.openLocalAgentMemoryDatabase(),
        module.isCurrentLocalAgentMemoryDatabase,
      ),
    )
    .catch(error => {
      store = undefined;
      throw error;
    }));

export const inferenceConsentReceipts: StoredInferenceConsentReceipts = {
  any: async () => (await load()).any(),
  has: async digest => (await load()).has(digest),
  save: async (digest, valid, more, proveMissing) =>
    (await load()).save(digest, valid, more, proveMissing),
  clear: async () => (await load()).clear(),
};

/**
 * Runs one withdrawal. Reuse stops before anything is awaited, and a mark outside the
 * database keeps it stopped after a relaunch until every step is stored. Each step is
 * tried, also after another one failed; the first failure is reported.
 */
async function withdraw(
  withdrawal: ConsentWithdrawal,
  steps: (
    attempt: (step: () => unknown) => Promise<void>,
    marked: Promise<unknown>,
  ) => Promise<void>,
) {
  beginConsentReset(withdrawal);
  const failures: unknown[] = [];
  // Without the mark the withdrawal still counts when all of its steps are stored.
  const marked = withdrawalMarks.write(withdrawal).then(
    () => true,
    () => false,
  );
  // Each step starts synchronously; even a synchronous owner failure is collected.
  await steps(async step => {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  }, marked);
  if (failures.length) throw failures[0];
  if (await marked) await withdrawalMarks.clear(withdrawal);
  finishConsentReset(withdrawal);
}

/**
 * Withdraws every stored transfer consent, for external AI and for external search. The
 * overseas choice is a consent of its own and stays as it is.
 */
export const resetInferenceConsentReceipts = () =>
  withdraw('transfers', async (attempt, marked) => {
    // The tombstones precede the cleanup. They keep a grant that could not be deleted
    // from sending after a relaunch, and the mark does so for the photo receipts.
    await Promise.all([
      marked,
      ...settingsConsentSlots.map(slot =>
        attempt(() => settingsConsentAuthority(slot).revoke()),
      ),
    ]);
    await attempt(async () => (await settingsConsentRepository()).clear());
    // Off before its receipts go: a consent given later never restarts sending by itself.
    await attempt(() => mealMenuAutoAnalysisStore.write(false));
    await attempt(() => writeMealRecordSharing(false));
    await attempt(() => inferenceConsentReceipts.clear());
  });

/**
 * Withdraws the overseas choice alone. The transfer consents and the two meal switches stay
 * stored, and send nothing: every send asks for this choice as well. Work that runs with an
 * approval stops at once, as at a withdrawal of the transfer consents.
 */
export const withdrawOverseasTransfer = () =>
  withdraw('overseas', async (attempt, marked) => {
    for (const slot of settingsConsentSlots)
      attempt(() => settingsConsentAuthority(slot).interrupt());
    await marked;
    // A switch value carried from an earlier version is told from the choices stored until now.
    await settleMealRecordSharing().catch(() => undefined);
    await attempt(() =>
      unifiedConsentChoicesStore.choose({ overseasTransfer: false }),
    );
  });

/**
 * Before a save asks for new consents: the person already confirmed these withdrawals, so
 * nothing they could not remove may count beside a new consent. It rejects while one of
 * them still fails, and the save then fails too.
 */
export async function finishEarlierWithdrawals() {
  if (await withdrawalUnfinished('transfers'))
    await resetInferenceConsentReceipts();
  if (await withdrawalUnfinished('overseas')) await withdrawOverseasTransfer();
}
