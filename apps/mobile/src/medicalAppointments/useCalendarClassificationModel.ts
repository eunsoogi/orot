import { useEffect, useRef, useState } from 'react';
import type {
  SelectedAiResolution,
  SelectedAiResolverOptions,
} from '../aiFeatures/integration/provider';
import { calendarModelStore } from '../calendarModelSettings/calendarModelStore';
import { resolveCalendarModel } from '../calendarModelSettings/resolveCalendarModel';
import { apiKeyCredentialStore } from '../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../providers/apiKey/apiKeyProviderRegistry';
import { chatGPTCredentialMutation } from '../providers/chatGPTConsentIdentity';
import { voiceSettingsStore } from '../voiceSettings/voiceSettingsStore';

interface SubscribableSelectionStore {
  readonly subscribeChanges?: (listener: () => void) => () => void;
}

/**
 * Resolves the calendar classification model once per owner/mutation revision.
 * Ordinary focus returns keep settled local and remote selections without
 * re-reading; actual selection or credential mutations invalidate and re-resolve
 * when the route is focused.
 */
export function useCalendarClassificationModel(
  focused: boolean,
  manual: boolean,
  selectedAiResolverOptions?: SelectedAiResolverOptions,
) {
  const [selectedAi, setSelectedAi] = useState<SelectedAiResolution | null>(
    null,
  );
  const [providerChecking, setProviderChecking] = useState(!manual);
  const [revision, setRevision] = useState(0);
  const settledRef = useRef<{
    readonly options: SelectedAiResolverOptions | undefined;
    readonly revision: number;
  } | null>(null);

  useEffect(() => {
    if (manual) return;
    const markDirty = () => {
      settledRef.current = null;
      setSelectedAi(current =>
        current?.status === 'ready' &&
        current.option.privacyBoundary === 'on-device'
          ? current
          : null,
      );
      setRevision(value => value + 1);
    };
    const customStore = selectedAiResolverOptions?.selectionStore as
      SubscribableSelectionStore | undefined;
    const unsubscribes: Array<() => void> = [
      calendarModelStore.subscribeChanges(markDirty),
      voiceSettingsStore.subscribe(markDirty),
      chatGPTCredentialMutation.subscribe(markDirty, markDirty),
      ...apiKeyProviders.map(descriptor =>
        apiKeyCredentialStore(descriptor).subscribe(markDirty),
      ),
    ];
    if (
      customStore &&
      customStore !== calendarModelStore &&
      typeof customStore.subscribeChanges === 'function'
    ) {
      unsubscribes.push(customStore.subscribeChanges(markDirty));
    }
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [manual, selectedAiResolverOptions]);

  useEffect(() => {
    if (manual) {
      // Manual entry is local-only and must not trigger provider/account reads.
      settledRef.current = null;
      setSelectedAi(null);
      setProviderChecking(false);
      return;
    }
    if (!focused) return;
    if (
      settledRef.current &&
      settledRef.current.options === selectedAiResolverOptions &&
      settledRef.current.revision === revision
    ) {
      return;
    }

    let active = true;
    setProviderChecking(true);
    setSelectedAi(current =>
      current?.status === 'ready' &&
      current.option.privacyBoundary === 'on-device'
        ? current
        : null,
    );
    // Provider and account lookups are independent from the local manual repository.
    Promise.resolve()
      .then(() => resolveCalendarModel(selectedAiResolverOptions))
      .then(value => {
        if (!active) return;
        settledRef.current = { options: selectedAiResolverOptions, revision };
        setSelectedAi(value);
      })
      .catch(() => {
        if (!active) return;
        settledRef.current = { options: selectedAiResolverOptions, revision };
        setSelectedAi({ status: 'unavailable' });
      })
      .finally(() => {
        if (active) setProviderChecking(false);
      });
    return () => {
      active = false;
    };
  }, [focused, manual, revision, selectedAiResolverOptions]);

  return { selectedAi, providerChecking };
}
