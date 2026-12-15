import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { bindFixturePhase } from './overviewHeartForegroundFixture';
import { AppState } from 'react-native';
import { type Appointment } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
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
import { AppRouteContent } from '../../AppRouteContent';
import { recordsRouteTestProps } from '../../testSupport/recordsRouteTestProps';
import { createNavigationController } from '../../../navigation/navigationController';
import type { AppNavigationRoute } from '../../appNavigationRoute';

/** Mounts the canonical Overview inside the owned conversation surface with an empty migrated database. */
export async function setupOverviewDashboard() {
  const sqlite = await openMigratedConnection(
    createHealthEvidenceTestDatabase(),
  );

  const { store, close } = await directPhotoComposerFixture({ hold: true });
  const protectedEvents = new Set<
    (event: ConversationExecutionEvent) => void
  >();
  let phase: 'active' | 'background' | 'inactive' = 'active';
  let allowed = true;
  const nativeAccess = jest.fn(async () => allowed);
  jest.mocked(useConversationSessions).mockReturnValue(store);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(sqlite.database);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => phase,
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
  // Navigation can retire a retained root before its next render.
  const isCurrent = jest.fn(() => true);
  const ownership = { isCurrent, subscribe: () => () => {} };
  const dashboard = (nextAppointment: Appointment | null = null) => (
    <ConversationScreen
      isEntryCurrent={() => true}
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
          nextAppointment={nextAppointment}
          actions={{
            ownership,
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
  );
  return {
    sqlite,
    push,
    send,
    openModel,
    nativeAccess,
    dashboard,
    isCurrent,
    move: bindFixturePhase(next => {
      phase = next;
      for (const listener of protectedEvents) listener({ kind: 'phase' });
    }),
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
