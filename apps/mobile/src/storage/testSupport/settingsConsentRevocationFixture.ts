import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../../agent/execution/consentAuthority';
import { finishConsentReset } from '../../agent/execution/consentRevision';
import { mealMenuAutoAnalysisStore } from '../../diet/mealMenuAutoAnalysisSetting';
import { inferenceConsentReceipts } from '../inferenceConsentStorage';
import { settingsConsentAuthority } from '../settingsConsentAuthority';
import { settingsConsentRepository } from '../settingsConsentRepository';
import {
  createSettingsConsentStorage,
  settingsConsentSlots,
  type SettingsConsentSlot,
} from '../settingsConsentStorage';
import { unifiedConsentChoicesStore } from '../unifiedConsentChoices';

jest.mock('../settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));

afterEach(() => {
  finishConsentReset();
  jest.restoreAllMocks();
});

/** Every slot holds an active consent, over a synthetic Keychain and one database. */
export async function fixture() {
  const connection = openSqliteTestDatabase(':memory:');
  const grants = createSettingsConsentStorage(connection.database);
  let sequence = 0;
  const states = new Map<string, ConsentAuthorityState>();
  let failWrite = false;
  const create = (slot: SettingsConsentSlot) =>
    createConsentAuthority(
      {
        read: async () => states.get(slot) ?? null,
        write: async state => {
          if (failWrite) throw new Error('Synthetic Keychain write failure');
          states.set(slot, { ...state });
        },
      },
      () => (++sequence).toString(16).padStart(64, '0'),
    );
  const owners = new Map(
    settingsConsentSlots.map(slot => [slot, create(slot)]),
  );
  jest
    .mocked(settingsConsentAuthority)
    .mockImplementation(slot => owners.get(slot)!);
  jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
  for (const [slot, owner] of owners) {
    const active = await owner.activate();
    await grants.stage(slot, active.generation, {
      version: 1,
      catalogVersion: 'model-settings-v1',
      identity: {
        providerId: 'synthetic',
        modelId: 'synthetic',
        recipient: 'Synthetic',
        authorityGeneration: active.generation,
        credentialEpoch: 'synthetic-epoch',
      },
      permissions: [
        {
          purpose: 'record_conversation',
          policyVersion: 'local-records-v1',
          dataCategories: ['conversation'],
          sourceKinds: ['personal_record'],
        },
      ],
    });
    await grants.activate(slot, active.generation, () => true);
  }
  const legacyClear = jest
    .spyOn(inferenceConsentReceipts, 'clear')
    .mockResolvedValue();
  const analysisSwitch = jest
    .spyOn(mealMenuAutoAnalysisStore, 'write')
    .mockResolvedValue();
  const choose = jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockResolvedValue();
  return {
    analysisSwitch,
    choose,
    connection,
    grants,
    create,
    owners,
    legacyClear,
    fail: () => {
      failWrite = true;
    },
  };
}
