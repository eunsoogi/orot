import * as Keychain from '../../../storage/deviceKeychain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import {
  createMealRecordSharingStore,
  mealRecordSharingStore,
} from '../../../storage/mealRecordSharingStorage';
import { settingsConsentAuthority } from '../../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../../storage/settingsConsentStorage';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../consentAuthority';
import {
  baseConversationPermissions,
  mealRecordPermissions,
} from '../conversationSettingsPermissions';
import { overseasTransferSelected } from '../overseasTransferSelection';
import { saveModelSettingsConsent } from '../saveModelSettingsConsent';
import {
  readSavedMealRecordSettings,
  type MealRecordSettingsServices,
} from '../savedMealRecordSettings';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../settingsConsentCatalog';
import { settingsConsentCredential } from '../settingsConsentCredential';
import { settingsConsentRecipient } from '../settingsConsentRecipient';

/**
 * A database as the earlier app left it: the meal record switch was only the meal rows of
 * the stored consent. The current code then starts and gives the switch its own table.
 * The test file replaces the consent authority, repository and credential modules.
 */
export async function savedMealRecordSettingsFixture(earlierMealRows = 0) {
  const sql = openSqliteTestDatabase(':memory:');
  const repository = createSettingsConsentStorage(sql.database);
  const providerId = 'anthropic-api';
  let selected = { providerId, modelId: 'synthetic' };
  let selectionRevision = 0;
  let epoch: string | null = 'epoch';
  let overseas = true;
  let unlocked = true;
  let persisted: ConsentAuthorityState | null = null;
  let generated = 0;
  const authority = createConsentAuthority(
    {
      read: async () => persisted,
      write: async state => {
        persisted = state;
      },
    },
    () => (++generated).toString(16).padStart(64, '0'),
  );
  jest.mocked(settingsConsentAuthority).mockReturnValue(authority);
  jest.mocked(settingsConsentRepository).mockResolvedValue(repository);
  jest.mocked(settingsConsentCredential).mockImplementation(async () => {
    const captured = epoch;
    return captured === null
      ? null
      : {
          epoch: captured,
          isCurrent: () => captured === epoch,
          subscribe: () => () => undefined,
        };
  });
  // No account is saved unless the test says so.
  jest.spyOn(Keychain, 'getGenericPassword').mockResolvedValue(false);
  const identity = (authorityGeneration: string) => ({
    ...selected,
    recipient: settingsConsentRecipient(selected.providerId)!,
    credentialEpoch: epoch ?? '',
    authorityGeneration,
  });
  /** Stores a consent of a new generation, as a model settings save does. */
  async function consent(mealRows: number = mealRecordPermissions.length) {
    const { generation } = await authority.activate();
    const token = `synthetic-consent-${generation.slice(-4)}`;
    await repository.stage('conversation', token, {
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: identity(generation),
      permissions: [
        ...baseConversationPermissions,
        ...mealRecordPermissions.slice(0, mealRows),
      ],
    });
    await repository.activate('conversation', token, () => true);
  }
  await consent(earlierMealRows);

  const store = createMealRecordSharingStore(sql.database);
  await store.read();
  jest
    .spyOn(mealRecordSharingStore, 'read')
    .mockImplementation(() => store.read());
  jest
    .spyOn(mealRecordSharingStore, 'write')
    .mockImplementation((on, stillValid) => store.write(on, stillValid));
  const liveWitness = () => {
    const captured = selectionRevision;
    return () => captured === selectionRevision;
  };
  const choose = (next: Partial<typeof selected>) => {
    selected = { ...selected, ...next };
    selectionRevision += 1;
  };
  const readSelection = jest
    .spyOn(providerSelectionStore, 'load')
    .mockImplementation(async () => selected);
  jest
    .spyOn(providerSelectionStore, 'liveWitness')
    .mockImplementation(liveWitness);
  // The shared setup of the host tests replaces this module.
  const selection = jest.requireMock<
    typeof import('../overseasTransferSelection')
  >('../overseasTransferSelection');
  const readOverseas = jest
    .spyOn(selection, 'overseasTransferStored')
    .mockImplementation(async () => overseas);
  jest
    .spyOn(selection, 'overseasTransferSelected')
    .mockImplementation(() => selection.overseasTransferStored());
  const services: MealRecordSettingsServices = {
    selection: { loadStrict: async () => selected, liveWitness },
    protection: { confirmAvailable: async () => unlocked },
    overseasSelected: () => overseasTransferSelected(),
    read: {
      resolveOwner: async () => null,
      resolveTarget: async (slot, domain) => {
        const active = await authority.current();
        return active && epoch !== null
          ? {
              slot,
              domain,
              identity: identity(active.generation),
              isCurrent: authority.witness(active.generation),
            }
          : null;
      },
      readGrant: repository.read,
    },
  };
  return {
    close: sql.close,
    database: sql.database,
    authority,
    consent,
    read: () =>
      readSavedMealRecordSettings(new AbortController().signal, services),
    stored: () => repository.read('conversation', 'model'),
    sharing: async () =>
      (await sql.database.execute('SELECT * FROM meal_record_sharing')).rows,
    choose,
    readSelection,
    readOverseas,
    /** Saves a Conversation model with its consent, as the model settings do. */
    saveModel: (modelId: string) =>
      saveModelSettingsConsent({
        slot: 'conversation',
        selection: { providerId, modelId },
        recipient: settingsConsentRecipient(providerId)!,
        remote: true,
        store: {
          load: async () => selected,
          save: async next => choose(next),
          clear: async () => undefined,
        },
        signal: new AbortController().signal,
        isCurrent: () => true,
      }),
    rotateCredential() {
      epoch = 'rotated';
    },
    signOut() {
      epoch = null;
    },
    selectOverseas(next: boolean) {
      overseas = next;
    },
    lock() {
      unlocked = false;
    },
  };
}
