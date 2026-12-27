import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createSettingsConsentStorage } from '../../../storage/settingsConsentStorage';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../consentAuthority';
import {
  settingsPermissionsForFeature,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from '../settingsConsentCatalog';
import { settingsConsentRecipient } from '../settingsConsentRecipient';
import { mealRecordPermissions } from '../conversationSettingsPermissions';
import { settingsSearchGrants } from '../settingsSearchGrants';
import {
  readSavedMealRecordSettings,
  type MealRecordSettingsServices,
} from '../savedMealRecordSettings';

export async function savedMealRecordSettingsFixture({
  initialMealRows = 0,
  unreadableSearch,
}: {
  readonly initialMealRows?: number;
  readonly unreadableSearch?: 'reported' | 'throws';
} = {}) {
  const sql = openSqliteTestDatabase(':memory:');
  const repository = createSettingsConsentStorage(sql.database);
  const selected = { providerId: 'anthropic-api', modelId: 'synthetic' };
  const recipient = settingsConsentRecipient(selected.providerId)!;
  let persisted: ConsentAuthorityState | null = null;
  let generated = 0;
  let selectionRevision = 0;
  let currentSelection = selected;
  let credentialEpoch = 'epoch';
  const authority = createConsentAuthority(
    {
      read: async () => persisted,
      write: async state => {
        persisted = state;
      },
    },
    () => (++generated).toString(16).padStart(64, '0'),
  );
  const granted = await authority.activate();
  const identity = {
    ...selected,
    recipient,
    credentialEpoch,
    authorityGeneration: granted.generation,
  };
  const permissions = settingsPermissionsForFeature(
    'conversation',
    selected.providerId,
    {
      selectedFile: 'original',
    },
  );
  const old = {
    version: 1 as const,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity,
    permissions: [
      ...permissions,
      ...mealRecordPermissions.slice(0, initialMealRows),
    ],
  };
  const search = settingsSearchGrants(identity, { web: true, medical: true });
  const baseToken = 'base-model-token-01';
  await repository.stage('conversation', baseToken, old);
  await repository.activate('conversation', baseToken, () => true);
  for (const { domain, grant } of search) {
    const token = 'base-search-' + domain;
    await repository.stage('conversation', token, grant, domain);
    await repository.activate('conversation', token, () => true, domain);
  }
  const services: MealRecordSettingsServices = {
    selection: {
      load: async () => currentSelection,
      liveWitness: () => {
        const captured = selectionRevision;
        return () => captured === selectionRevision;
      },
      subscribeChanges: () => () => undefined,
    },
    credential: async () => {
      const epoch = credentialEpoch;
      return {
        epoch,
        isCurrent: () => epoch === credentialEpoch,
        subscribe: () => () => undefined,
      };
    },
    authority: () => authority,
    repository: async () => repository,
    read: {
      resolveOwner: async () => null,
      resolveTarget: async (slot, domain) => {
        const active = await authority.current();
        if (!active) return null;
        return {
          slot,
          domain,
          identity: {
            ...currentSelection,
            recipient,
            credentialEpoch,
            authorityGeneration: active.generation,
          },
          isCurrent: authority.witness(active.generation),
        };
      },
      readGrant: repository.read,
      readReviewGrant: async (slot, domain) => {
        if (domain === 'public-web' && unreadableSearch === 'reported')
          return { status: 'unreadable' };
        if (domain === 'public-web' && unreadableSearch === 'throws')
          throw new Error('Synthetic protected read failed');
        return repository.readReviewGrant(slot, domain);
      },
    },
  };
  return {
    close: sql.close,
    authority,
    repository,
    old,
    permissions,
    search,
    selected,
    read: () =>
      readSavedMealRecordSettings(new AbortController().signal, services),
    replace: () => {
      currentSelection = { ...currentSelection, modelId: 'alternate' };
      selectionRevision++;
    },
    rotate: () => {
      credentialEpoch = 'rotated';
    },
  };
}
