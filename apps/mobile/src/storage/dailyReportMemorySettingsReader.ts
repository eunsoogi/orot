import type { SqlDatabase } from '@orot/storage';
import type { createConsentAuthority } from '../agent/execution/consentAuthority';
import { publishDailyReportMemoryTap } from './dailyReportMemoryTap';

export type DailyMemoryEnableReceiptProof = {
  device: string;
  sqlGeneration: number;
  current: () => boolean;
  epoch: number;
};

export function createDailyMemorySettingsReader(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  openAuthority: () => ReturnType<typeof createConsentAuthority>,
  revocation: { epoch: number; blocked: boolean },
  enableReceipts: WeakMap<object, DailyMemoryEnableReceiptProof>,
) {
  /** Settings reads distinguish durable OFF from consent that cannot be verified. */
  return async function readSettings(
    stillVisible: () => boolean,
    enableReceipt?: object,
  ): Promise<{ enabled: boolean; publishEnable?: () => boolean } | undefined> {
    await ensure();
    if (!stillVisible()) return undefined;
    const startupRevocation = revocation.epoch;
    const authority = await openAuthority().reviewState();
    if (!authority?.current() || !stillVisible()) return undefined;
    const { rows } = await database.execute(
      'SELECT enabled, generation, device_epoch FROM daily_report_automatic_memory WHERE singleton = 1',
    );
    if (
      !authority.current() ||
      !stillVisible() ||
      revocation.epoch !== startupRevocation
    )
      return undefined;
    if (rows.length === 0)
      return authority.kind === 'unset' ? { enabled: false } : undefined;
    const row = rows[0];
    if (
      rows.length !== 1 ||
      !row ||
      typeof row.generation !== 'number' ||
      !Number.isSafeInteger(row.generation) ||
      row.generation < 0
    )
      return undefined;
    if (
      authority.kind === 'revoked' &&
      row.enabled === 0 &&
      row.device_epoch === null
    )
      return { enabled: false };
    if (
      authority.kind === 'active' &&
      !revocation.blocked &&
      row.enabled === 1 &&
      row.device_epoch === authority.generation
    ) {
      const grant = enableReceipt && enableReceipts.get(enableReceipt);
      if (
        !grant ||
        grant.device !== authority.generation ||
        grant.sqlGeneration !== row.generation ||
        grant.current !== stillVisible ||
        grant.epoch !== startupRevocation
      )
        return { enabled: true };
      const sqlGeneration = row.generation;
      return {
        enabled: true,
        publishEnable() {
          if (!enableReceipt || !enableReceipts.delete(enableReceipt))
            return false;
          if (
            !stillVisible() ||
            !authority.current() ||
            revocation.epoch !== startupRevocation ||
            revocation.blocked
          )
            return false;
          publishDailyReportMemoryTap({
            database,
            sqlGeneration,
            deviceGeneration: authority.generation,
            // The exact enable should remain usable after leaving Settings.
            current: authority.current,
          });
          return true;
        },
      };
    }
    // An interrupted, mismatched, or unverifiable preference is not OFF.
    return undefined;
  };
}
