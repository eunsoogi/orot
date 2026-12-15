import { useEffect, useRef, useState } from 'react';
import {
  canReuseConsent,
  consentRevision,
} from '../../agent/execution/consentRevision';
import {
  canDiscloseSelectedFile,
  isExactSelectedFilePermission,
} from '../../agent/execution/selectedFileConsentScope';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { parseSettingsConsentGrant } from '../../agent/execution/settingsConsentGrant';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { useSettingsConsentReadServices } from '../../agent/execution/SettingsConsentReadServices';
import type { ProviderSelectionOption, ProviderSelectionStore } from './types';

/**
 * Tracks the Settings toggle for `conversation_selected_file` separately from photo consent.
 * Starts off for newly chosen models and preloads the saved grant only for an unchanged target.
 */
export function useSavedSelectedFileConsent(store: ProviderSelectionStore) {
  const services = useSettingsConsentReadServices();
  const pending = useRef<AbortController | undefined>(undefined);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => () => pending.current?.abort(), [services, store]);

  // A switch edit owns the draft even when it returns to the initial off value.
  // Storage reads can finish after cancellation, so retire their owner too.
  function change(checked: boolean) {
    pending.current?.abort();
    pending.current = undefined;
    setEnabled(checked);
  }

  function choose(option?: ProviderSelectionOption, sameTarget = false) {
    change(false);
    if (!option || !sameTarget || !canDiscloseSelectedFile(option)) return;
    const recipient = settingsConsentRecipient(option.provider.id);
    if (!recipient || !services.resolveTarget || !canReuseConsent()) return;
    const controller = new AbortController();
    pending.current = controller;
    const revision = consentRevision();
    const selected = {
      providerId: option.provider.id,
      modelId: option.modelId,
    };

    (async () => {
      try {
        const owner = await services.resolveTarget?.('conversation', 'model', {
          ...selected,
          recipient,
          selected,
          signal: controller.signal,
        });
        if (
          controller.signal.aborted ||
          pending.current !== controller ||
          consentRevision() !== revision ||
          !owner?.isCurrent()
        )
          return;
        const raw = await services.readGrant('conversation', 'model');
        const grant = parseSettingsConsentGrant(raw);
        if (
          controller.signal.aborted ||
          pending.current !== controller ||
          consentRevision() !== revision ||
          !owner.isCurrent() ||
          !grant ||
          grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
          grant.identity.providerId !== owner.identity.providerId ||
          grant.identity.modelId !== owner.identity.modelId ||
          grant.identity.recipient !== owner.identity.recipient ||
          grant.identity.authorityGeneration !==
            owner.identity.authorityGeneration ||
          grant.identity.credentialEpoch !== owner.identity.credentialEpoch
        )
          return;
        setEnabled(grant.permissions.some(isExactSelectedFilePermission));
      } catch {
        // An unreadable grant must not overwrite a later manual choice.
      } finally {
        if (pending.current === controller) pending.current = undefined;
      }
    })();
  }

  return {
    choose,
    enabled,
    setEnabled: change,
  };
}
