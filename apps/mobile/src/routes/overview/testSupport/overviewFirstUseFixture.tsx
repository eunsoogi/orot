import type { ReactNode } from 'react';
import type { MedicalDocumentImportService } from '../../../medicalDocuments/medicalDocumentImportService';
import { AppState } from 'react-native';
import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/localEvidenceTestSupport';
import { ConversationScreen } from '../../../ragConversation/ConversationScreen';
import { useConversationSessions } from '../../../ragConversation/ConversationSessionsContext';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { directPhotoComposerFixture } from '../../../ragConversation/testSupport/directPhotoComposerFixture';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { ConversationModelSelectorControl } from '../../../aiFeatures/integration/ConversationModelSelectorControl';
import { AppOverviewDataRouteContent } from '../../AppOverviewDataBoundary';
import { AppRouteContent } from '../../AppRouteContent';
import { recordsRouteTestProps } from '../../testSupport/recordsRouteTestProps';
import { createNavigationController } from '../../../navigation/navigationController';
import type { AppNavigationRoute } from '../../appNavigationRoute';

export async function setupOverviewFirstUse() {
  const sqlite = createHealthEvidenceTestDatabase();
  await runMigrations(sqlite.database);
  const { store, close } = await directPhotoComposerFixture({ hold: true });
  const protectedEvents = new Set<
    (event: ConversationExecutionEvent) => void
  >();
  let allowed = true;
  let visible = true;
  const nativeAccess = jest.fn(async () => allowed);
  jest.mocked(useConversationSessions).mockReturnValue(store);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(sqlite.database);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: nativeAccess,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      protectedEvents.add(listener);
      return () => {
        protectedEvents.delete(listener);
      };
    },
  });
  const nav = createNavigationController<AppNavigationRoute>('root');
  const push = jest.fn();
  const send = jest.fn(async (_question: string) => {
    throw new Error('Synthetic explicit send');
  });
  const openModel = jest.fn();
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const dashboard = (destination?: ReactNode) => (
    <>
      <ConversationScreen
        isEntryCurrent={() => visible}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={send}
        providerSelection={
          <ConversationModelSelectorControl
            embedded
            shown={{ status: 'selection-required' }}
            onPress={openModel}
          />
        }
        overviewContent={
          <AppRouteContent
            {...recordsRouteTestProps()}
            activeTab="overview"
            actions={{
              route: nav.getSnapshot().currentRoute,
              push,
              replace: jest.fn(),
              onBack: jest.fn(),
              onHome: jest.fn(),
              registerLeaveState: () => () => {},
            }}
          />
        }
      />
      {destination}
    </>
  );
  return {
    sqlite,
    push,
    send,
    openModel,
    nativeAccess,
    dashboard,
    importRoute(
      service: MedicalDocumentImportService,
      onBack: () => Promise<boolean>,
    ) {
      return (
        <AppOverviewDataRouteContent
          {...recordsRouteTestProps()}
          documentImportService={service}
          actions={{
            route: {
              ...nav.getSnapshot().currentRoute,
              name: 'medical-document-import',
            },
            push,
            replace: jest.fn(),
            onBack,
            ownership: { isCurrent: () => true, subscribe: () => () => {} },
            onHome: jest.fn(),
            registerLeaveState: () => () => {},
          }}
        />
      );
    },
    setVisible(value: boolean) {
      visible = value;
    },
    revoke() {
      allowed = false;
      for (const listener of protectedEvents)
        listener({ kind: 'protectedData', available: false });
    },
    dispose() {
      close();
      sqlite.close();
      AppState.currentState = previousPhase;
    },
  };
}
