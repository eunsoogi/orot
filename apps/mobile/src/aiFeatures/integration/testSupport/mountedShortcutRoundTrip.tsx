import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ColdConversationSourceOwner } from '../coldConversationSourceResolvers';
import { ResolveArchivedCitationContext } from '../../../ragConversation/useArchivedCitationOpen';
import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { fixtureReceipt } from '../../../storage/testSupport/nativeTransactionOwnershipFixture';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { useConversationSessions } from '../../../ragConversation/ConversationSessionsContext';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { AiFeatureSharedNavigationStateProvider } from '../AiFeatureSharedNavigationState';
import { useOverviewOwnedHealthWidgets } from '../../../routes/overview/OverviewOwnedHealthWidgets';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { AiFeatureFlow } from '../AiFeatureFlow';
import { ConversationOverviewContent } from '../../../ragConversation/ConversationOverviewContent';
import type {
  AiFeatureServiceDependencies,
  AiFeatureServices,
} from '../featureServices';
import type { ExecutionConsentPort } from '@orot/agent-runtime';

export async function createMountedShortcutRoundTrip(
  setup: (database: SqlDatabase) => Promise<{
    services: AiFeatureServices;
    dependencies: AiFeatureServiceDependencies;
    consent: ExecutionConsentPort;
  }>,
  options: {
    readonly archiveOwner?: true;
    readonly overview?: true;
    readonly scopedMutation?: true;
    readonly onOpenArchivedSource?: (
      services: AiFeatureServices,
      reference: EvidenceReference,
      owner: ColdConversationSourceOwner,
    ) => void;
    /** Mount the canonical At a Glance root: its widgets and its own composer. */
    readonly dedicatedReportAnalysis?: boolean;
    readonly home?: () => import('react').ReactNode;
  } = {},
) {
  const folder = mkdtempSync(join(tmpdir(), 'orot-shortcut-round-trip-'));
  const file = join(folder, 'synthetic.sqlite');
  const prior = AppState.currentState;
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);

  AppState.currentState = 'active';
  let db = await openMigratedConnection(openSqliteTestDatabase(file));

  function adapter() {
    if (!options.overview && !options.scopedMutation) return db.database;
    let tail = Promise.resolve();
    const native = db.database;
    const queued: SqlDatabase = {
      ...native,
      transaction(operation) {
        const result = tail.then(() => native.transaction(operation));
        tail = result.then(
          () => {},
          () => {},
        );
        return result;
      },
    };
    return guardedNativeDatabase(
      queued,
      undefined,
      options.scopedMutation ? fixtureReceipt({ database: queued }) : undefined,
    );
  }
  let database = adapter();
  let storage = createConversationArtifactStorage(database);
  let stopCanonical: (() => void) | undefined;
  let canonicalCurrent = true;
  const retireCanonical = () => {
    canonicalCurrent = false;
    stopCanonical?.();
    stopCanonical = undefined;
  };
  let store!: ConversationSessions;
  let open: Awaited<ReturnType<typeof render>> | undefined;
  const route = {
    ...(options.archiveOwner
      ? { ownership: { isCurrent: () => true, subscribe: () => () => {} } }
      : {}),
    route: { name: 'conversation-follow-up' as const, key: 'synthetic-route' },
    push: jest.fn(),
    replace: jest.fn(),
    onBack: jest.fn(),
    onHome: jest.fn(),
    registerLeaveState: () => () => {},
  };
  const isCurrent = () => true;
  let showHistory: ((show: boolean) => void) | undefined;

  async function mount() {
    if (options.scopedMutation) {
      await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => canonicalCurrent,
        () => canonicalCurrent,
        {
          canDrain: () => false,
          registerStop: stop => {
            stopCanonical = stop;
          },
        },
      );
    }
    const { services, dependencies, consent } = await setup(database);

    function Widget() {
      const owner = useConversationSessions();
      return (
        useOverviewOwnedHealthWidgets({
          active: true,
          isCurrent,
          ownership: route.ownership,
          services,
          store: owner,
          onOpenSource: (reference, sourceOwner) => {
            if (sourceOwner)
              options.onOpenArchivedSource?.(services, reference, sourceOwner);
          },
        }).possibility ?? null
      );
    }
    function Scene() {
      store = useConversationSessions();
      const [history, show] = useState(false);
      showHistory = show;
      // Select the stock History route without mocking the renderer or its restoration.
      const navigation = history
        ? {
            ...route,
            route: { ...route.route, name: 'conversation-history' as const },
          }
        : route;
      const feature = (
        <AiFeatureFlow
          consent={consent}
          services={services}
          serviceDependencies={dependencies}
          navigation={navigation}
          onOpenArticle={jest.fn()}
          isEntryCurrent={isCurrent}
        />
      );
      const flow = options.home ? (
        <ConversationOverviewContent.Provider
          value={{
            body: options.home(),
            dedicatedReportAnalysis: options.dedicatedReportAnalysis,
            // The At a Glance root owns its widgets' data access.
            ownership: route.ownership ?? {
              isCurrent: () => true,
              subscribe: () => () => {},
            },
          }}
        >
          {feature}
        </ConversationOverviewContent.Provider>
      ) : (
        feature
      );
      return options.overview ? (
        <>
          {flow}
          <ResolveArchivedCitationContext.Provider
            value={services.resolveArchivedCitation}
          >
            <Widget />
          </ResolveArchivedCitationContext.Provider>
        </>
      ) : (
        flow
      );
    }
    open = await render(
      <AiFeatureSharedNavigationStateProvider
        conversationSessionOptions={services.conversationSessionOptions()}
      >
        <Scene />
      </AiFeatureSharedNavigationStateProvider>,
    );
    return open;
  }
  return {
    async showHistory(show: boolean) {
      await act(async () => {
        showHistory?.(show);
      });
    },
    conversationSessions: () => store,
    database: () => database,
    storage: () => storage,
    mount,
    async reopen(synchronize = true) {
      const [owner] = (await storage.listSessions()).items;
      if (!owner) throw new Error('The shortcut did not commit a session.');
      await open?.unmount();
      retireCanonical();
      db.close();
      db = openSqliteTestDatabase(file);
      canonicalCurrent = true;
      database = adapter();
      storage = createConversationArtifactStorage(database);
      const reopened = await mount();
      if (synchronize)
        await act(async () => {
          await store.synchronizeModel();
        });
      expect(await storage.activeSessionVersion(owner.id)).toBe(owner.version);
      expect(route.push).not.toHaveBeenCalled();
      return reopened;
    },
    async close() {
      await open?.unmount();
      retireCanonical();
      db.close();
      AppState.currentState = prior;
      motion.mockRestore();

      rmSync(folder, { recursive: true, force: true });
    },
  };
}
