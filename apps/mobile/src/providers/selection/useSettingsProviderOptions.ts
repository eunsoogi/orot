import { useEffect, useRef, useState } from 'react';
import { subscribeChatGPTAccountChanges } from './chatGPTServices';
import type { SelectedAiResolverOptions } from './resolveSelectedAiProvider';

/** Preserve a pending choice when returning from an unchanged account screen.
 * Multiple sign-in events while covered require only one catalog refresh. */
export function useSettingsProviderOptions(
  isFocused: boolean,
  options?: SelectedAiResolverOptions,
) {
  const wasFocused = useRef(isFocused);
  const focusedRef = useRef(isFocused);
  focusedRef.current = isFocused;
  const pendingAccountRefresh = useRef(false);
  const [accountRefreshKey, setAccountRefreshKey] = useState(0);
  useEffect(
    () =>
      subscribeChatGPTAccountChanges(() => {
        // Refresh on return only when a child account screen actually ran sign-in or sign-out.
        if (!focusedRef.current) pendingAccountRefresh.current = true;
      }),
    [],
  );
  useEffect(() => {
    if (isFocused && !wasFocused.current && pendingAccountRefresh.current) {
      pendingAccountRefresh.current = false;
      setAccountRefreshKey(key => key + 1);
    }
    wasFocused.current = isFocused;
  }, [isFocused]);

  return {
    accountRefreshKey,
    selectionStore: options?.selectionStore,
    chatGPTServices: options?.chatGPTServices,
    loadAppleOption: options?.loadAppleOption,
  };
}
