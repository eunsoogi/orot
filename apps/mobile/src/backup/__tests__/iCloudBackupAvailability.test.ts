import { NativeModules } from 'react-native';
import {
  ICLOUD_BACKUP_AVAILABILITY,
  readICloudBackupAccountState,
  readICloudBackupAvailability,
} from '../iCloudBackupAvailability';

test('passes through every native availability code unchanged', async () => {
  for (const code of ICLOUD_BACKUP_AVAILABILITY) {
    await expect(readICloudBackupAvailability(async () => code)).resolves.toBe(
      code,
    );
  }
});

test('reports unknown or malformed native values as a failure', async () => {
  for (const value of [
    'ready',
    '',
    null,
    undefined,
    1,
    { code: 'available' },
  ]) {
    await expect(readICloudBackupAvailability(async () => value)).resolves.toBe(
      'failed',
    );
  }
});

test('reports a rejected native call as a failure instead of throwing', async () => {
  await expect(
    readICloudBackupAvailability(async () => {
      throw new Error('bridge unavailable');
    }),
  ).resolves.toBe('failed');
});

test('treats a binary without the native module as unavailable in this build', async () => {
  const original = NativeModules.ICloudBackupModule;
  delete NativeModules.ICloudBackupModule;
  try {
    await expect(readICloudBackupAvailability()).resolves.toBe(
      'unavailableInBuild',
    );
  } finally {
    if (original) NativeModules.ICloudBackupModule = original;
  }
});

test('uses the native module answer by default', async () => {
  const original = NativeModules.ICloudBackupModule;
  NativeModules.ICloudBackupModule = {
    availability: jest.fn(async () => 'icloudSignedOut'),
  };
  try {
    await expect(readICloudBackupAvailability()).resolves.toBe(
      'icloudSignedOut',
    );
  } finally {
    if (original) NativeModules.ICloudBackupModule = original;
    else delete NativeModules.ICloudBackupModule;
  }
});

test('reads the account state from the native module without starting a backup', async () => {
  const original = NativeModules.ICloudBackupModule;
  const accountState = jest.fn(async () => 'accountChanged');
  NativeModules.ICloudBackupModule = { accountState };
  try {
    await expect(readICloudBackupAccountState()).resolves.toBe(
      'accountChanged',
    );
    expect(accountState).toHaveBeenCalledWith({ userInitiated: false });
    await expect(readICloudBackupAccountState(async () => 'x')).resolves.toBe(
      'failed',
    );
  } finally {
    NativeModules.ICloudBackupModule = original;
  }
});
