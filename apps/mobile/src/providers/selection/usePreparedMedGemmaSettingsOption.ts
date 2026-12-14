import { useEffect, useState } from 'react';
import { NativeEventEmitter } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { optionalConversationExecutionModule } from '../../ragConversation/conversationExecutionNativeModule';
import { createNativeSelectedLocalMedGemmaProvider } from '../medgemma/nativeSelectedLocalMedGemmaProvider';
import {
  LOCAL_MEDGEMMA_MODEL,
  LOCAL_MEDGEMMA_PROVIDER,
} from '../medgemma/localMedGemmaSelection';
import type { ProviderSelectionOption } from './types';

export const ordinarySettingsRequirements = { inputTypes: ['text'] } as const;

export function usePreparedMedGemmaSettingsOption(enabled: boolean) {
  const [option, setOption] = useState<ProviderSelectionOption>();
  useEffect(() => {
    setOption(undefined);
    const bridge = optionalConversationExecutionModule();
    if (
      !enabled ||
      !bridge?.isPreparedOrdinaryLocalModel ||
      !bridge.selectPreparedOrdinaryLocalModel
    )
      return;
    let mounted = true;
    let revision = 0;
    let ready = false;
    const listeners = new Set<() => void>();
    const provider = createNativeSelectedLocalMedGemmaProvider(
      { providerId: LOCAL_MEDGEMMA_PROVIDER, modelId: LOCAL_MEDGEMMA_MODEL },
      {
        current: () => mounted && ready,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      },
    );
    if (!provider) return;
    const candidate: ProviderSelectionOption = {
      provider,
      modelId: LOCAL_MEDGEMMA_MODEL,
      displayName: provider.displayName,
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    };
    const retire = () => {
      revision++;
      ready = false;
      listeners.forEach(listener => listener());
      if (mounted) setOption(undefined);
    };
    const refresh = () => {
      const attempt = ++revision;
      bridge.isPreparedOrdinaryLocalModel?.().then(
        available => {
          if (!mounted || attempt !== revision) return;
          if (available !== true) return retire();
          ready = true;
          setOption(candidate);
        },
        () => {
          if (mounted && attempt === revision) retire();
        },
      );
    };
    const phase = subscribeToAppStateChanges(state => {
      if (state === 'active') refresh();
      else retire();
    });
    let events: { remove(): void } | undefined;
    try {
      events = new NativeEventEmitter(bridge).addListener(
        'ConversationExecutionChanged',
        (event: { kind?: unknown; available?: unknown } | null) => {
          if (event?.kind === 'ordinaryLocalPreparationChanged') refresh();
          if (event?.kind === 'protectedData' && event.available === false)
            retire();
        },
      );
    } catch {
      // Initial read and foreground retry still use the exact native proof.
    }
    refresh();
    return () => {
      mounted = false;
      retire();
      events?.remove();
      phase.remove();
    };
  }, [enabled]);
  return enabled ? option : undefined;
}
