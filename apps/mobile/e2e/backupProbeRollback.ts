import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from '../src/storage/deviceKeychain';
import {
  isDatabaseKeyBackupEligible,
  migrateDatabaseKeyForBackup,
} from '../src/backup/nativeBackupMigration';
import { runAgentMemoryProbe } from '../src/memory/agentMemoryProbe';
import { runStorageProbe } from '../src/storage/e2eProbe';
import { requireBackupProbeBridge } from './backupProbeBridge';
import {
  BackupRollbackProbeFailure,
  type BackupRollbackStep,
} from './backupProbeFailure';
import type { BackupProbeResult } from './backupProbeTypes';

const databaseKeyService = 'com.orot.mobile.database-encryption-key.v1';
const databaseKeyAccount = 'database';

async function readDatabaseKey() {
  const credentials = await getGenericPassword({ service: databaseKeyService });
  if (credentials === false || credentials.username !== databaseKeyAccount) {
    throw new Error('The synthetic database key is unavailable.');
  }
  return credentials;
}

// Force a one-shot native readback miss after updating an existing device-only key.
export async function runKeyRollbackProbe(): Promise<BackupProbeResult> {
  // Retain only the fixed phase for the first escaping failure. The injected
  // migration error is expected and must still pass every rollback assertion.
  let step: BackupRollbackStep = 'storage-preparation';
  try {
    await runStorageProbe('fresh');
    await runAgentMemoryProbe('fresh');
    await runAgentMemoryProbe('delete');
    step = 'keychain-state';
    const original = await readDatabaseKey();
    const saved = await setGenericPassword(
      databaseKeyAccount,
      original.password,
      {
        service: databaseKeyService,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      },
    );
    if (saved === false)
      throw new Error('The device-only rollback fixture was not saved.');

    const probe = requireBackupProbeBridge();
    if ((await probe.backupKeyAccessibilityForProbe()) !== 'this-device-only') {
      throw new Error(
        'The rollback probe did not start from a device-only key.',
      );
    }
    step = 'fault-injection';
    if (!(await probe.armPostUpdateReadbackFailureForProbe())) {
      throw new Error('The post-update readback failure was not armed.');
    }

    let migrationRejected = false;
    try {
      await migrateDatabaseKeyForBackup();
    } catch {
      migrationRejected = true;
    }
    step = 'rollback-verification';
    const after = await readDatabaseKey();
    const afterAccessibility = await probe.backupKeyAccessibilityForProbe();
    const readbackFailureWasTriggered =
      await probe.postUpdateReadbackFailureWasTriggeredForProbe();
    const keyEligible = await isDatabaseKeyBackupEligible();
    if (
      !migrationRejected ||
      !readbackFailureWasTriggered ||
      after.password !== original.password ||
      afterAccessibility !== 'this-device-only' ||
      keyEligible
    ) {
      throw new Error(
        'A failed migration did not restore the same device-only key.',
      );
    }
    return {
      evidenceScope: 'synthetic-simulator-process-restart',
      keyPreserved: true,
      keyEligible,
      rollbackVerified: true,
      keyAccessibility: afterAccessibility,
    };
  } catch (error) {
    throw new BackupRollbackProbeFailure(step, error);
  }
}

// Reopen storage after process restart to verify the rollback kept its original key usable.
export async function verifyRollbackRecovery(): Promise<BackupProbeResult> {
  const keyMigration = await migrateDatabaseKeyForBackup();
  await runStorageProbe('restart');
  await runAgentMemoryProbe('tombstone-restart');
  const keyEligible = await isDatabaseKeyBackupEligible();
  if (!keyEligible)
    throw new Error('Storage did not recover after the key rollback.');
  return {
    evidenceScope: 'synthetic-simulator-process-restart',
    keyMigration,
    keyPreserved: true,
    keyEligible,
    storageRelationsReopened: true,
  };
}
