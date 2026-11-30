import { useCallback, useMemo, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { retirePhotoRouteGeneration } from '../ragConversation/conversationPhotoRouteGeneration';
import type { AppRootTab } from '../navigation/rootTabs';

export interface RecordsTabAuthority {
  readonly capture: () => () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

export function useAppRootTab() {
  const [activeTab, setActiveTab] = useState<AppRootTab>('overview');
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
      if (previous === 'overview' || tab === 'overview')
        retirePhotoRouteGeneration();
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
    setActiveTab(tab);
  }, []);
  const capturePromptTab = useCallback(() => {
    const prior = revision.current;
    return () =>
      activeTabRef.current === 'overview' && revision.current === prior;
  }, []);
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
    recordsTabAuthority,
    subscribeRootConversationVisibility,
  };
}
