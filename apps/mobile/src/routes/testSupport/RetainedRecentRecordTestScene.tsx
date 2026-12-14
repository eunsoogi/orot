import type { ComponentProps } from 'react';
import { Text } from 'react-native';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import type { createNavigationController } from '../../navigation/navigationController';
import type { AppRootTab } from '../../navigation/rootTabs';
import {
  AppRetainedConversationTab,
  rootTabPresentationGuards,
} from '../AppRetainedConversationTab';
import { AppRouteContent } from '../AppRouteContent';
import { RecordsHubSection } from '../RecordsHubSection';
import { RecordSourceNavigationProvider } from '../RecordSourceNavigation';
import type { recentRouteProps } from './recentRecordsRouteTestSupport';
import { useAppRootTab } from '../useAppRootTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecordsSourcePaging } from '../RecordsSourcePagingContext';
import { SavedMemoryLoaderContext } from '../../memory/SavedMemoryLoaderContext';

export function RetainedRecentRecordTestScene({
  controller,
  props,
  loadMemories,
  setSelect,
}: {
  controller: ReturnType<typeof createNavigationController<AppNavigationRoute>>;
  props: ReturnType<typeof recentRouteProps>;
  loadMemories: ComponentProps<
    typeof SavedMemoryLoaderContext.Provider
  >['value'];
  setSelect: (select: (tab: AppRootTab) => void) => void;
}) {
  const tab = useAppRootTab();
  setSelect(tab.selectActiveTab);
  return (
    <SavedMemoryLoaderContext.Provider value={loadMemories}>
      <RecordsSourcePaging.Provider value>
        <RecordSourceNavigationProvider>
          <NavigationRouteAdapter controller={controller}>
            {actions => {
              const records = (
                <AppRouteContent
                  {...props}
                  actions={actions}
                  activeTab="records"
                  recordsTabAuthority={tab.recordsTabAuthority}
                />
              );
              return (
                <AppRetainedConversationTab
                  actions={actions}
                  activeTab={tab.activeTab}
                  conversationOnOverview
                  renderConversation={(_actions, child) => child}
                  {...rootTabPresentationGuards(
                    controller,
                    actions.route,
                    tab.activeTabRef,
                    true,
                  )}
                >
                  {actions.route.name !== 'root' ? (
                    records
                  ) : tab.activeTab === 'records' ? (
                    <RecordsHubSection>{records}</RecordsHubSection>
                  ) : (
                    <Text>Synthetic sibling tab</Text>
                  )}
                </AppRetainedConversationTab>
              );
            }}
          </NavigationRouteAdapter>
        </RecordSourceNavigationProvider>
      </RecordsSourcePaging.Provider>
    </SavedMemoryLoaderContext.Provider>
  );
}
