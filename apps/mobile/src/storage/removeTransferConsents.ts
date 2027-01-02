import type { SqlExecutor } from '@orot/storage';
import {
  setupMealMenuAutoAnalysis,
  turnOffMealMenuAutoAnalysis,
} from '../diet/mealMenuAutoAnalysisSetting';
import { turnOffMealRecordSharing } from './mealRecordSharingStorage';
import { clearSettingsConsentReceipts } from './settingsConsentCommitReceipt';

/** Each table that stores a consent to send or the meal record switch, and how it is
 * taken back. The policy row stays: it is an acknowledgment and allows no transfer. */
const consentTables = {
  unified_consent_choices:
    'UPDATE unified_consent_choices SET overseas_transfer = 0 WHERE overseas_transfer = 1',
  inference_consent_receipts: 'DELETE FROM inference_consent_receipts',
  settings_inference_grants: 'DELETE FROM settings_inference_grants',
  settings_joint_activation_receipts: clearSettingsConsentReceipts,
  meal_record_sharing: turnOffMealRecordSharing,
};

/**
 * Takes back every transfer consent stored in one database and turns the meal record
 * switch and the automatic menu analysis off, inside the caller's transaction. It changes only the rows: the
 * marks in this device's Keychain allow nothing without them. A database from an
 * earlier version may lack a consent table; that table holds no consent.
 * Returns whether a consent or the automatic analysis was there to stop.
 */
export async function removeTransferConsents(
  tx: SqlExecutor,
): Promise<boolean> {
  let removed = false;
  for (const [table, removal] of Object.entries(consentTables)) {
    const { rows } = await tx.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table],
    );
    if (rows.length && (await tx.execute(removal)).rowsAffected) removed = true;
  }
  // Without a row, or without the table, the analysis is on, so `off` is always written.
  await setupMealMenuAutoAnalysis(tx);
  if ((await tx.execute(turnOffMealMenuAutoAnalysis)).rowsAffected)
    removed = true;
  return removed;
}
