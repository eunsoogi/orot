import type { ReactNode } from 'react';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import {
  productionSettingsConsentReadServices,
  SettingsConsentReadServicesContext,
} from '../../../agent/execution/SettingsConsentReadServices';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../../../providers/selection/types';
import * as repository from '../../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../../storage/settingsConsentStorage';

/** The app's own consent check over a synthetic database: the owner, the saved
 * grant and the coverage rule are the shipping ones. */
export function composerOpeningConsent(
  database: SqlDatabase,
  selection: ProviderSelection,
  beforeCheck: (request: OutboundProcessingRequest) => Promise<void>,
) {
  jest
    .spyOn(repository, 'settingsConsentRepository')
    .mockResolvedValue(createSettingsConsentStorage(database));
  const services = {
    ...productionSettingsConsentReadServices,
    resolveOwner: async (request: OutboundProcessingRequest) => {
      await beforeCheck(request);
      return productionSettingsConsentReadServices.resolveOwner(request);
    },
  };
  return {
    /** What the confirmation in model settings saves, with no optional input. */
    approve: () =>
      saveModelSettingsConsent({
        slot: 'conversation',
        selection,
        recipient: settingsConsentRecipient(selection.providerId)!,
        remote: true,
        store: providerSelectionStore,
        signal: new AbortController().signal,
        isCurrent: () => true,
      }),
    Boundary: ({ children }: { children: ReactNode }) => (
      <SettingsConsentReadServicesContext.Provider value={services}>
        {children}
      </SettingsConsentReadServicesContext.Provider>
    ),
  };
}
