import { syntheticHealthPatternTools } from '../../../aiFeatures/integration/testSupport/healthPatternToolsFixture';
import {
  PersonalToolSourceRoute,
  type PersonalSourceLease,
} from '../../../ragConversation/personalToolSourceRoute';
import { useEffect } from 'react';
import { act, render, screen } from '@testing-library/react-native';
import type { LanguageModelProvider } from '@orot/model-runtime';
import type { ConsentDecision } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { AiFeatureFlow } from '../../../aiFeatures/integration/AiFeatureFlow';
import type { AiFeatureRouteName } from '../../../aiFeatures/integration/aiFeatureNavigation';
import { AiFeatureSharedNavigationStateProvider } from '../../../aiFeatures/integration/AiFeatureSharedNavigationState';
import { NavigationRouteAdapter } from '../../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../../navigation/navigationController';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import { createHealthPatternFeatures } from '../../../aiFeatures/integration/healthPatternFeatures';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  reportProvider,
  selectedReportProvider,
} from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../../ragConversation/ConversationSessionsContext';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { bindCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import type { HealthPatternReadOwner } from '../healthPatternScreenTypes';
import { OverviewOwnedAnalysisRoute } from '../OverviewOwnedAnalysisRoute';
import { modelResult } from './patternModelResult';
import {
  installDensePatternProtectedScene,
  seedDensePatternObservations,
  type PatternRecords,
} from './seedDensePatternObservations';

export { modelResult };

const live = () => true;
const owner = { isCurrent: live, subscribe: () => () => {} };
const foreground = (listener: (visible: boolean) => void) => {
  listener(true);
  return () => {};
};
/** Either the owned screen with a stand-in source opener, or the pushed route
 * with the production navigation, visibility and in-place source sheet. */
type PatternHost =
  | 'pushed-route'
  | {
      isSelected: () => boolean;
      open: (lease: PersonalSourceLease) => boolean;
      ownsRoute?: () => boolean;
    };
type ModelBinding = (store: ReturnType<typeof useConversationSessions>) => void;
function RootModel({ bind }: { bind: ModelBinding }) {
  const store = useConversationSessions();
  useEffect(() => bind(store), [bind, store]);
  return null;
}

export const other = () =>
  screen.findByTestId('health-pattern-other-questions');
export const rows = () => screen.queryAllByTestId(/^health-pattern-question-/u);

/** Real mounted feature, aggregate receipts and retention. Only the native
 * protection surface, observations and selected provider are synthetic. */
export function ownedPatternScreenFixture() {
  const db = openFinalSaveSqlite(true);
  const scene = installDensePatternProtectedScene();
  const provider: LanguageModelProvider = reportProvider();
  const selection = selectedReportProvider(provider);
  const selectedAi = jest.fn(async (): Promise<typeof selection> => ({
    ...selection,
    onDeviceSelectionWitness: owner,
  }));
  const generate = jest
    .spyOn(provider, 'generate')
    .mockImplementation(async request => {
      const wire = JSON.stringify(request.messages);
      const presentation = wire.includes('observed-average')
        ? 'observed-average'
        : wire.includes('no-meaningful-difference')
          ? 'no-meaningful-difference'
          : 'difference-first';
      return modelResult({ presentation }, ['e1']);
    });
  const authorize = jest.fn(async (): Promise<ConsentDecision> => 'authorized');
  const consent = { authorize };
  const features = createHealthPatternFeatures(
    consent,
    selectedAi,
    syntheticHealthPatternTools(),
  );
  const summary = jest.fn(features.readCommittedHealthPatternSummary);
  const recommend = jest.fn(features.recommendHealthPatterns);
  let activeOwner: HealthPatternReadOwner | undefined;
  const launch = jest.fn<
    ReturnType<HealthPatternReadOwner['launch']>,
    Parameters<HealthPatternReadOwner['launch']>
  >(function (this: HealthPatternReadOwner, ...args) {
    return this.launch(...args);
  });
  const services = {
    ...createAiFeatureServices(consent),
    ...features,
    readCommittedHealthPatternSummary: summary,
    recommendHealthPatterns: recommend,
    healthPatternRoute: {
      async acquire(
        input: Parameters<typeof features.healthPatternRoute.acquire>[0],
      ) {
        const op = await features.healthPatternRoute.acquire(input);
        activeOwner = op;
        return op && { ...op, launch: launch.bind(op) };
      },
    },
  };
  let dispose: (() => Promise<void>) | undefined;
  let leaveScreen = () => false;
  const repository = createRecordRepository(db.database);
  const sid = 'pattern-mounted';
  return {
    ...scene,
    db,
    selectedAi,
    generate,
    authorize,
    summary,
    recommend,
    launch,
    repository,
    sid,
    /** One suggestion request makes one model call, plus retries of an
     * unusable proposal within its model-call limit of three. */
    suggestionCallsSince(before: number) {
      const made = generate.mock.calls.length - before;
      expect(made).toBeGreaterThanOrEqual(1);
      expect(made).toBeLessThanOrEqual(3);
      return generate.mock.calls.length;
    },
    get activeOwner() {
      return activeOwner;
    },
    async mount(
      mode: 'empty' | PatternRecords,
      segments = 2,
      host?: PatternHost,
    ) {
      const source = host === 'pushed-route' ? undefined : host;
      const now = new Date();
      await prepareBorrowedDatabase(db.database);
      if (mode !== 'empty')
        await seedDensePatternObservations(repository, now, segments, mode);
      const storage = createConversationArtifactStorage(db.database);
      await storage.createSession(sid, await storage.currentGeneration());
      await initializeMemoryOnlyTempStore(db.database);
      const model = selection.selection;
      bindCanonicalEvidenceOwner(() => db.database);
      let next = 0;
      const binding = Promise.withResolvers<Parameters<ModelBinding>[0]>();
      const options = {
        continuousSession: async () => ({
          id: sid,
          version: 0,
          model,
          updatedAt: now.toISOString(),
        }),
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => 'pattern-mounted-' + ++next,
          now: () => now.toISOString(),
        }),
        restoreSession: async () => [],
      };
      const direct = (
        <ConversationSessionsProvider
          subscribeRootConversationVisibility={foreground}
          options={options}
        >
          <RootModel bind={binding.resolve} />
          <PersonalToolSourceRoute.Provider value={source?.open ?? null}>
            <OverviewOwnedAnalysisRoute
              kind="health-summary"
              ownership={
                source?.ownsRoute
                  ? { ...owner, isCurrent: source.ownsRoute }
                  : owner
              }
              isCurrent={source?.isSelected ?? live}
              services={services}
              onOpenSource={() => {}}
            />
          </PersonalToolSourceRoute.Provider>
        </ConversationSessionsProvider>
      );
      const pushed = () => {
        const navigation =
          createNavigationController<AiFeatureRouteName>('entry');
        navigation.push('overview-health-summary');
        leaveScreen = () =>
          navigation.reconcileNativeBack(
            navigation.getSnapshot().currentRoute.key,
          );
        return (
          <AiFeatureSharedNavigationStateProvider
            conversationSessionOptions={options}
            subscribeRootConversationVisibility={foreground}
          >
            <RootModel bind={binding.resolve} />
            <NavigationRouteAdapter
              controller={navigation}
              contentLayoutOwner={appContentLayoutOwner}
            >
              {actions =>
                actions.route.name === 'entry' ? null : (
                  <AiFeatureFlow
                    consent={consent}
                    navigation={actions}
                    onOpenArticle={() => {}}
                    services={services}
                  />
                )
              }
            </NavigationRouteAdapter>
          </AiFeatureSharedNavigationStateProvider>
        );
      };
      ({ unmount: dispose } = await render(
        host === 'pushed-route' ? pushed() : direct,
      ));
      const store = await binding.promise;
      await act(() => store.synchronizeModel());
      await other();
      return storage;
    },
    /** Back from the pushed route, with the conversation still alive. */
    leaveScreen: () => leaveScreen(),
    async close() {
      await dispose?.();
      bindCanonicalEvidenceOwner(() => undefined);
      scene.restoreScene();
      db.close();
    },
  };
}
