import { createSettingsConsentStorage } from '../../../storage/settingsConsentStorage';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../consentAuthority';
import {
  baseConversationPermissions,
  mealRecordPermissions,
} from '../conversationSettingsPermissions';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../settingsConsentCatalog';
import {
  createDailyReportScopeDeclineStore,
  type DailyReportScopeUpgradeServices,
} from '../dailyReportScopeUpgrade';
import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
} from '../../../providers/openAiResponses/openAiResponsesIdentity';
import type { SettingsConsentGrant } from '../settingsConsentGrant';

function legacyPermissions(withMeals: boolean) {
  const base = baseConversationPermissions.filter(
    row =>
      !(row.purpose === 'daily_report' && row.policyVersion.endsWith('-v3')),
  );
  const meals = withMeals
    ? mealRecordPermissions.filter(
        row =>
          !(
            row.purpose === 'daily_report' && row.policyVersion.endsWith('-v3')
          ),
      )
    : [];
  return [...base, ...meals];
}

/** Shared SQLite fixture for testing the one-time Daily Summary v3 consent sheet. */
export async function setupDailyReportScopeUpgradeFixture(withMeals: boolean) {
  let persisted: ConsentAuthorityState | null = null;
  let generated = 0;
  let selectionGeneration = 0;
  let epoch = 'epoch-1';
  let selected = {
    providerId: OPENAI_RESPONSES_PROVIDER_ID,
    modelId: 'gpt-6-luna',
  };
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(fn => fn());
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

  return {
    authority,
    setModel(modelId: string) {
      selected = { ...selected, modelId };
      selectionGeneration += 1;
      notify();
    },
    setAccount(nextEpoch: string) {
      epoch = nextEpoch;
      notify();
    },
    async revoke() {
      await authority.suspend();
      notify();
    },
    async build(database: Parameters<typeof createSettingsConsentStorage>[0]) {
      const storage = createSettingsConsentStorage(database);
      const declineStore = createDailyReportScopeDeclineStore(database);
      const initial: SettingsConsentGrant = {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          ...selected,
          recipient: OPENAI_RESPONSES_RECIPIENT,
          authorityGeneration: granted.generation,
          credentialEpoch: epoch,
        },
        permissions: legacyPermissions(withMeals),
      };
      const initToken = 'init-token-1234567890';
      await storage.stage('conversation', initToken, initial, 'model');
      await storage.activate('conversation', initToken, () => true, 'model');

      const services: DailyReportScopeUpgradeServices = {
        read: {
          resolveOwner: async () => null,
          readGrant: (slot, domain) => storage.read(slot, domain),
          readReviewGrant: (slot, domain) =>
            storage.readReviewGrant(slot, domain),
          resolveTarget: async (slot, domain, req) => {
            const state = await authority.current();
            if (!state) return null;
            const witness = authority.witness(state.generation);
            return {
              slot,
              domain,
              identity: {
                providerId: req.providerId,
                modelId: req.modelId,
                recipient: req.recipient,
                authorityGeneration: state.generation,
                credentialEpoch: epoch,
              },
              isCurrent: () =>
                witness() &&
                selected.providerId === req.providerId &&
                selected.modelId === req.modelId,
              subscribeInvalidation: fn => {
                listeners.add(fn);
                const off = authority.subscribe(fn);
                return () => {
                  listeners.delete(fn);
                  off();
                };
              },
            };
          },
        },
        selection: {
          load: async () => selected,
          liveWitness: () => {
            const captured = selectionGeneration;
            return () => selectionGeneration === captured;
          },
          subscribeChanges: fn => {
            listeners.add(fn);
            return () => listeners.delete(fn);
          },
        },
        authority: () => authority,
        repository: async () => storage,
        credential: async () => {
          const captured = epoch;
          return {
            epoch: captured,
            isCurrent: () => epoch === captured,
            subscribe: fn => {
              listeners.add(fn);
              return () => listeners.delete(fn);
            },
          };
        },
        declineStore: async () => declineStore,
      };
      return { storage, services, initial };
    },
  };
}
