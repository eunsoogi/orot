import type { SqlDatabase, SqlExecutor } from '@orot/storage';

/** The slots that a save in the model settings can grant. */
export const savedSettingsSlots = [
  'conversation',
  'calendar',
  'voice',
  'voice-responses',
] as const;
const held = `slot IN (${savedSettingsSlots.map(() => '?').join(', ')})`;
const grantColumns = ['activation_id', 'slot', 'domain', 'state', 'grant_json'];

/** Each of these tables exists only once something was stored in it. */
async function rowsOf(tx: SqlExecutor, table: string, columns: string) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table],
  );
  return rows.length
    ? (await tx.execute(`SELECT ${columns} FROM ${table}`)).rows
    : null;
}

const receipts = (tx: SqlExecutor) =>
  rowsOf(tx, 'inference_consent_receipts', 'digest');
const voicePair = (tx: SqlExecutor) =>
  rowsOf(tx, 'settings_voice_pair_selection', 'pair_json');

/**
 * Reads the consents that the model settings hold, and returns a write that puts exactly
 * these back in one transaction. A withdrawal in between makes `valid` false, and then
 * nothing comes back.
 */
export async function captureSettingsConsentRows(database: SqlDatabase) {
  let before: Awaited<ReturnType<typeof readAll>> | undefined;
  async function readAll(tx: SqlExecutor) {
    return {
      grants: (
        await tx.execute(
          `SELECT ${grantColumns.join(', ')} FROM settings_inference_grants
           WHERE state = 'active' AND ${held}`,
          [...savedSettingsSlots],
        )
      ).rows,
      digests: ((await receipts(tx)) ?? []).map(({ digest }) => digest),
      pair: (await voicePair(tx))?.[0]?.pair_json,
    };
  }
  await database.transaction(async tx => {
    before = await readAll(tx);
  });
  const { grants, digests, pair } = before!;
  return (valid: () => boolean) =>
    database.transaction(async tx => {
      const check = () => {
        if (!valid()) throw new Error('Consent changed before it was restored');
      };
      check();
      await tx.execute(
        `DELETE FROM settings_inference_grants WHERE state = 'pending' AND ${held}`,
        [...savedSettingsSlots],
      );
      const now = await readAll(tx);
      // Only what the save changed is written, so that one row that cannot be stored
      // does not stop the way back of the others.
      const exact = (row: object) => JSON.stringify(row);
      const kept = new Set(grants.map(exact));
      const present = new Set(now.grants.map(exact));
      for (const row of now.grants)
        if (!kept.has(exact(row)))
          await tx.execute(
            'DELETE FROM settings_inference_grants WHERE activation_id = ?',
            [row.activation_id as string],
          );
      for (const row of grants)
        if (!present.has(exact(row)))
          await tx.execute(
            `INSERT INTO settings_inference_grants (${grantColumns.join(', ')})
             VALUES (?, ?, ?, ?, ?)`,
            grantColumns.map(column => row[column] as string),
          );
      for (const digest of now.digests)
        if (!digests.includes(digest))
          await tx.execute(
            'DELETE FROM inference_consent_receipts WHERE digest = ?',
            [digest as string],
          );
      if (now.pair !== pair) {
        await tx.execute('DELETE FROM settings_voice_pair_selection');
        if (pair !== undefined)
          await tx.execute(
            'INSERT INTO settings_voice_pair_selection (slot, pair_json) VALUES (1, ?)',
            [pair as string],
          );
      }
      check();
    });
}
