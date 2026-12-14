import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useLayoutEffect, useState } from 'react';
import { AppState } from 'react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import {
  APPLE_FOUNDATION_MODEL_SELECTION_ID,
  loadAppleSelectionOption,
} from '../providers/selection/options';

import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';

type Current = () => boolean;

/** Presentation only. The title service still owns the exact selection and native admission at tap. */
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
      if (AppState.currentState !== 'active' || !owner.isCurrent()) return;
      const selected = providerSelectionStore.liveWitness();
      if (!selected) return;
      const current = () =>
        active && request === revision && owner.isCurrent() && selected();
      const checkAvailability = async () => {
        const choice = await providerSelectionStore.load();
        if (!current()) return;
        if (
          choice?.providerId !== APPLE_PROVIDER_ID ||
          choice.modelId !== APPLE_FOUNDATION_MODEL_SELECTION_ID
        ) {
          settled = true;
          return;
        }
        const option = await loadAppleSelectionOption();
        if (!current()) return;
        settled = true;
        if (
          option.provider.id === choice.providerId &&
          option.modelId === choice.modelId &&
          option.privacyBoundary === 'on-device' &&
          option.availability.status === 'available'
        )
          setProof({ sourceId, owner, current });
      };
      checkAvailability().catch(() => {
        // An unavailable proof leaves the ordinary analysis controls in place.
      });
    };
    const stopSelection = providerSelectionStore.subscribeChanges(refresh);
    const stopOwner = owner.subscribe(refresh);
    const stopProtection = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {
        protectionLost = true;
        revision++;
        settled = false;
        setProof(undefined);
      },
      false,
      () => {
        if (!protectionLost) return;
        protectionLost = false;
        if (AppState.currentState === 'active') refresh();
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
