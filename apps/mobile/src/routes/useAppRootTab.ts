import { useCallback, useMemo, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { reportsLocalDataClear } from '../localDataClear/localDataClearSession';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from './appNavigationRoute';
import type { AppRootTab } from '../navigation/rootTabs';

export interface RecordsTabAuthority {
  readonly capture: () => () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

export function useAppRootTab() {
  // A batched away-and-back still needs a fresh set of home callbacks.
  const [{ activeTab }, setSelection] = useState<{ activeTab: AppRootTab }>({
    activeTab: reportsLocalDataClear() ? 'settings' : 'overview',
  });
  const activeTabRef = useRef(activeTab);
  const revision = useRef(0);
  const recordsVisibility = useRef(new Set<() => void>());
  const conversationVisibility = useRef(new Set<(visible: boolean) => void>());
  const subscribeRootConversationVisibility = useCallback(
    (listener: (visible: boolean) => void) => {
      conversationVisibility.current.add(listener);
      listener(activeTabRef.current === 'overview');
      return () => {
        conversationVisibility.current.delete(listener);
      };
    },
    [],
  );
  const selectActiveTab = useCallback((target: AppRootTab) => {
    const tab = target === 'conversation' ? 'overview' : target;
    const previous = activeTabRef.current;
    if (previous !== tab) {
      // A retained Overview draft must not keep the keyboard open over the new tab's rail.
      if (previous === 'overview') Keyboard.dismiss();
      revision.current += 1;
    }
    activeTabRef.current = tab;
    // Root intent is synchronous; a pre-commit scene can still finish a read.
    if ((previous === 'overview') !== (tab === 'overview'))
      for (const listener of conversationVisibility.current)
        listener(tab === 'overview');
    if ((previous === 'records') !== (tab === 'records'))
      for (const listener of recordsVisibility.current) listener();
    if (previous !== tab) setSelection({ activeTab: tab });
  }, []);
  const captureTab = useCallback((tab: AppRootTab) => {
    const prior = revision.current;
    return () => activeTabRef.current === tab && revision.current === prior;
  }, []);
  const capturePromptTab = useCallback(
    () => captureTab('overview'),
    [captureTab],
  );
  const captureDietTab = useCallback(() => captureTab('diet'), [captureTab]);
  const recordsTabAuthority = useMemo<RecordsTabAuthority>(
    () => ({
      capture() {
        const prior = revision.current;
        // Only the exact visible Records tab epoch admits a retained local action.
        return () =>
          activeTabRef.current === 'records' && revision.current === prior;
      },
      subscribe(listener) {
        recordsVisibility.current.add(listener);
        return () => {
          recordsVisibility.current.delete(listener);
        };
      },
    }),
    [],
  );
  return {
    activeTab,
    activeTabRef,
    selectActiveTab,
    capturePromptTab,
    // A detail round trip restores the root key, but replaces the stack.
    // Tab changes can leave that stack untouched, so capture both identities.
    captureHomeEntry(controller: NavigationController<AppNavigationRoute>) {
      const tab = capturePromptTab();
      const { routes } = controller.getSnapshot();
      return () => tab() && controller.getSnapshot().routes === routes;
    },
    captureDietTab,
    recordsTabAuthority,
    subscribeRootConversationVisibility,
  };
}
