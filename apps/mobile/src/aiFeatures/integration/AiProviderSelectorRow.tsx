import { useEffect, useState } from 'react';
import {
  resolvedProviderPresentation,
  type Presentation,
} from './conversationModelControlCopy';
import { ConversationModelSelectorControl } from './ConversationModelSelectorControl';
import type {
  OnDeviceSelectionWitness,
  ResolveConversationModelDisplay,
  SavedPlatformChoice,
  SelectedAiResolution,
} from './provider';
interface AiProviderSelectorRowProps {
  readonly onPress: () => void;
  readonly resolveSelectedAi: ResolveConversationModelDisplay;
  readonly revision: number;
  readonly embedded?: boolean;
}
type ScopedPresentation = {
  readonly resolve: ResolveConversationModelDisplay;
  readonly revision: number;
  readonly value: Presentation;
};
/** Reads the saved choice for display and leaves unavailable choices explicit, with no provider fallback. */
export function AiProviderSelectorRow({
  onPress,
  resolveSelectedAi,
  revision,
  embedded = false,
}: AiProviderSelectorRowProps) {
  const [scoped, setScoped] = useState<ScopedPresentation>();
  const shown: Presentation =
    scoped?.resolve === resolveSelectedAi && scoped.revision === revision
      ? scoped.value
      : { status: 'loading' };
  useEffect(() => {
    // The first read on mount is the only automatic read. App lifecycle and
    // lock notifications keep the displayed name; only a real selection or
    // credential change (or a new revision) replaces it.
    let active = true;
    let invalidated = false;
    let exactPlatform: SavedPlatformChoice | undefined;
    let observedName: string | undefined;
    let settled: SelectedAiResolution | undefined;
    let ownsSelection: OnDeviceSelectionWitness | null = null;
    let unsubscribe: (() => void) | undefined;
    let unsubscribeCredential: (() => void) | undefined;
    const publish = (value: Presentation) => {
      if (active) setScoped({ resolve: resolveSelectedAi, revision, value });
    };
    const invalidate = () => {
      invalidated = true;
      publish({ status: 'unavailable' });
    };
    const current = () =>
      active && !invalidated && (!ownsSelection || ownsSelection.isCurrent());
    publish({ status: 'loading' });
    resolveSelectedAi({
      selection(witness) {
        if (!current()) return;
        if (!witness) {
          invalidate();
          return;
        }
        ownsSelection = witness;
        unsubscribe = witness.subscribe(invalidate);
        if (!witness.isCurrent()) invalidate();
      },
      savedChatGPTName(name, credential) {
        if (!current() || !ownsSelection?.isCurrent()) return;
        unsubscribeCredential?.();
        unsubscribeCredential = credential.subscribe(invalidate);
        if (!credential.isCurrent()) {
          invalidate();
          return;
        }
        observedName = name;
        if (settled?.status === 'ready') return;
        publish(
          settled
            ? resolvedProviderPresentation(settled, undefined, name)
            : { status: 'saved-chatgpt', name, local: false },
        );
      },
      savedPlatformName(name, platform) {
        if (!current()) return;
        exactPlatform = platform;
        observedName = name;
        publish({ status: 'saved', name, local: platform === 'on-device' });
      },
    }).then(
      result => {
        if (!current()) return;
        settled = result;
        publish(
          resolvedProviderPresentation(result, exactPlatform, observedName),
        );
      },
      () => {
        if (current()) publish({ status: 'unavailable' });
      },
    );
    return () => {
      active = false;
      unsubscribe?.();
      unsubscribeCredential?.();
    };
  }, [resolveSelectedAi, revision]);
  return (
    <ConversationModelSelectorControl
      shown={shown}
      onPress={onPress}
      embedded={embedded}
    />
  );
}
