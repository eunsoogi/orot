import { AppState, Text, type AppStateStatus } from 'react-native';
import { DietHomeScreen } from '../../diet/testSupport/dietHomeScreen';
import { mealIdsFor } from '../../diet/dietRegistration';
import {
  DietRepositoryContext,
  DietSessionContext,
} from '../../diet/dietSession';
import { withMealPhotoStamps } from '../../diet/stampedDietRepository';
import { mealPhotoNative } from '../../diet/mealPhotoNative';
import { dietScreenFixture } from '../../diet/testSupport/dietScreenSupport';
import { preparedPhoto } from '../../diet/testSupport/dietTestSupport';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import type { AppRootTab } from '../../navigation/rootTabs';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import {
  AppRetainedConversationTab,
  rootTabPresentationGuards,
} from '../AppRetainedConversationTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { useRootTabPresentation } from '../RetainedRootTabPresentation';

export async function createHarness(stampedPhotos = false) {
  const fixture = await dietScreenFixture();
  const initialPhase = AppState.currentState;
  const phaseListeners = new Set<(phase: AppStateStatus) => void>();
  const phaseMock = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      phaseListeners.add(listener);
      return {
        remove: () => {
          phaseListeners.delete(listener);
        },
      };
    });
  AppState.currentState = 'active';
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const photo = preparedPhoto('a', '2026-12-07T03:34:10.000Z');
  fixture.store(photo.id);
  const photos = [photo];
  if (stampedPhotos) {
    const second = preparedPhoto('b', '2026-12-07T03:34:11.000Z');
    fixture.store(second.id);
    photos.push(second);
  }
  const drafts = [{ key: photo.id, photos }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  const days = jest.spyOn(fixture.repository, 'loadDay');
  const files = jest.spyOn(fixture.repository, 'photoFiles');
  const controller = createNavigationController<AppNavigationRoute>('root');
  const home = controller.getSnapshot().currentRoute;
  const actions: NavigationRouteActions<AppNavigationRoute> = {
    ...fixture.actions,
    route: home,
    ownership: {
      isCurrent: () => {
        const { currentRoute, isTransitioning } = controller.getSnapshot();
        return !isTransitioning && currentRoute === home;
      },
      isRouteActive: () => controller.getSnapshot().currentRoute === home,
      subscribe: controller.subscribe,
    },
    registerLeaveState: () => () => {},
  };
  const selected = { current: 'diet' as AppRootTab };
  let available = true;
  const losses = new Set<() => void>();
  const restored = new Set<() => void>();
  const confirmAvailable = jest.fn(async () => available);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => AppState.currentState === 'active',
    readAvailability: async () => available,
    confirmAvailable,
    subscribeToLoss(onLoss, onAvailable) {
      losses.add(onLoss);
      if (onAvailable) restored.add(onAvailable);
      return () => {
        losses.delete(onLoss);
        if (onAvailable) restored.delete(onAvailable);
      };
    },
  });
  const renderedRepository = stampedPhotos
    ? withMealPhotoStamps(fixture.repository, fixture.native)
    : fixture.repository;
  const repository = () => renderedRepository;
  const otherRepository = () => renderedRepository;
  function Diet() {
    const scene = useRootTabPresentation(actions);
    return <DietHomeScreen actions={scene.actions} active={scene.visible} />;
  }
  const root = (tab: AppRootTab, changedRepository = false) => {
    selected.current = tab;
    return (
      <DietRepositoryContext.Provider
        value={changedRepository ? otherRepository : repository}
      >
        <DietSessionContext.Provider value={fixture.session}>
          <AppRetainedConversationTab
            actions={actions}
            activeTab={tab}
            conversationOnOverview
            {...rootTabPresentationGuards(
              controller,
              actions.route,
              selected,
              false,
            )}
            renderConversation={(_, body) => body}
          >
            {tab === 'diet' ? <Diet /> : <Text>{tab}</Text>}
          </AppRetainedConversationTab>
        </DietSessionContext.Provider>
      </DietRepositoryContext.Provider>
    );
  };
  return {
    ...fixture,
    close() {
      AppState.currentState = initialPhase;
      phaseMock.mockRestore();
      fixture.close();
    },
    phase(next: AppStateStatus) {
      AppState.currentState = next;
      for (const listener of phaseListeners) listener(next);
    },
    confirmAvailable,
    controller,
    root,
    days,
    files,
    photo,
    photoIds: photos.map(item => item.id),
    lock() {
      available = false;
      for (const event of [...losses]) event();
    },
    unlock() {
      available = true;
      for (const event of [...restored]) event();
    },
  };
}
