import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useLayoutEffect, useState } from 'react';
import { AppState } from 'react-native';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { apiKeyCredentialStore } from '../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../providers/apiKey/apiKeyProviderRegistry';
import { chatGPTCredentialMutation } from '../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';

type Current = () => boolean;

/** Presentation only. Exposes the title action when the saved conversation model
 * resolves ready without fallback; the title service still enforces exact
 * selection, consent, and native admission at tap time. */
export function useRecordingTitleEligibility(
  sourceId: string,
  owner?: NavigationRouteOwnership,
  enabled = false,
) {
  const [proof, setProof] = useState<{
    sourceId: string;
    owner: NavigationRouteOwnership;
    current: Current;
  }>();
  useLayoutEffect(() => {
    if (!enabled || !owner?.isCurrent()) return;
    let revision = 0;
    let active = true;
    let settled = false;
    let protectionLost = false;
    const refresh = () => {
      settled = false;
      const request = ++revision;
      setProof(undefined);
      if (
        protectionLost ||
        AppState.currentState !== 'active' ||
        !owner.isCurrent()
      )
        return;
      const selected = providerSelectionStore.liveWitness();
      if (!selected) return;
      const current = () =>
        active && request === revision && owner.isCurrent() && selected();
      const checkAvailability = async () => {
        const resolved = await resolveSelectedAiProvider({
          // Presentation only; the title service resolves again on tap.
          allowPendingContext: true,
        });
        if (!current()) return;
        settled = true;
        if (
          resolved.status === 'ready' &&
          resolved.selection.providerId === resolved.provider.id &&
          resolved.option.provider.id === resolved.provider.id &&
          resolved.selection.modelId === resolved.modelId &&
          resolved.option.modelId === resolved.modelId &&
          resolved.option.availability.status === 'available' &&
          (resolved.remoteProcessing
            ? resolved.option.privacyBoundary === 'selected-context-remote'
            : resolved.option.privacyBoundary === 'on-device' &&
              resolved.onDeviceSelectionWitness?.isCurrent() === true)
        )
          setProof({ sourceId, owner, current });
      };
      checkAvailability().catch(() => {
        // An unavailable proof leaves the ordinary analysis controls in place.
      });
    };
    const stopSelection = providerSelectionStore.subscribeChanges(refresh);
    const stopChatGPT = chatGPTCredentialMutation.subscribe(refresh);
    const stopApiKeys = apiKeyProviders.map(descriptor =>
      apiKeyCredentialStore(descriptor).subscribe(refresh),
    );
    const stopOwner = owner.subscribe(refresh);
    const stopProtection = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {
        protectionLost = true;
        if (!settled) revision++;
      },
      () => {
        if (!protectionLost) return;
        protectionLost = false;
        if (!settled && AppState.currentState === 'active') refresh();
      },
    );
    // An ordinary phase change only interrupts an unfinished read.
    const phase = subscribeToAppStateChanges(next => {
      if (settled) return;
      if (next === 'active') refresh();
      else revision++;
    });
    refresh();
    return () => {
      active = false;
      stopSelection();
      stopChatGPT();
      stopApiKeys.forEach(stop => stop());
      stopOwner();
      stopProtection?.();
      phase.remove();
    };
  }, [enabled, owner, sourceId]);
  return () =>
    enabled &&
    proof?.sourceId === sourceId &&
    proof.owner === owner &&
    proof.current();
}
