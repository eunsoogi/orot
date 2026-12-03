import { backupProbeFailureReceipt } from '../e2e/backupProbeFailure';
import { runKeyRollbackProbe } from '../e2e/backupProbeRollback';

const mockCalls: string[] = [];
const mockPrivateError = new Error('synthetic secret /private/path record-id');
const mockDeviceOnly = 'this-device-only';
const mockKey = 'synthetic-key';
let mockFailure: string | undefined;

function mockReach(step: string) {
  mockCalls.push(step);
  if (mockFailure === step) throw mockPrivateError;
}

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'protected' },
  getGenericPassword: async () => {
    mockReach('read-key');
    return { username: 'database', password: mockKey };
  },
  setGenericPassword: async () => {
    mockReach('write-key');
    return true;
  },
}));

jest.mock('../src/backup/nativeBackupMigration', () => ({
  migrateDatabaseKeyForBackup: async () => {
    mockReach('migrate');
    if (mockFailure !== 'migration-accepted') throw mockPrivateError;
  },
  isDatabaseKeyBackupEligible: async () => {
    mockReach('check-eligibility');
    return false;
  },
}));

jest.mock('../src/storage/e2eProbe', () => ({
  runStorageProbe: async () => mockReach('storage'),
}));

jest.mock('../src/memory/agentMemoryProbe', () => ({
  runAgentMemoryProbe: async (stage: string) => mockReach('memory-' + stage),
}));

jest.mock('../e2e/backupProbeBridge', () => ({
  requireBackupProbeBridge: () => ({
    backupKeyAccessibilityForProbe: async () => {
      mockReach('accessibility');
      return mockDeviceOnly;
    },
    armPostUpdateReadbackFailureForProbe: async () => {
      mockReach('arm');
      return true;
    },
    postUpdateReadbackFailureWasTriggeredForProbe: async () => {
      mockReach('readback-fault');
      return mockFailure !== 'readback-not-triggered';
    },
  }),
}));

beforeEach(() => {
  mockCalls.length = 0;
  mockFailure = undefined;
});

test.each([
  ['memory-delete', 'storage-preparation', 'memory-delete'],
  ['write-key', 'keychain-state', 'write-key'],
  ['accessibility', 'keychain-state', 'accessibility'],
  ['arm', 'fault-injection', 'arm'],
  ['check-eligibility', 'rollback-verification', 'check-eligibility'],
  ['readback-not-triggered', 'rollback-verification', 'check-eligibility'],
  ['migration-accepted', 'rollback-verification', 'check-eligibility'],
])(
  'reports %s using the fixed phase and stops after the first escaping failure',
  async (fault, rollbackStep, finalCall) => {
    mockFailure = fault;
    const current = await runKeyRollbackProbe().catch(error =>
      backupProbeFailureReceipt('rollback', error),
    );
    expect(current).toEqual({
      stage: 'rollback',
      reason: 'unclassified-probe-failure',
      rollbackStep,
    });
    expect(mockCalls.at(-1)).toBe(finalCall);
  },
);

test('an expected injected rejection still has to prove rollback before success', async () => {
  await expect(runKeyRollbackProbe()).resolves.toEqual({
    evidenceScope: 'synthetic-simulator-process-restart',
    keyPreserved: true,
    keyEligible: false,
    rollbackVerified: true,
    keyAccessibility: mockDeviceOnly,
  });
  expect(mockCalls).toEqual([
    'storage',
    'memory-fresh',
    'memory-delete',
    'read-key',
    'write-key',
    'accessibility',
    'arm',
    'migrate',
    'read-key',
    'accessibility',
    'readback-fault',
    'check-eligibility',
  ]);
});
