import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useLayoutEffect, type ReactNode } from 'react';
import { AppState, Dimensions, Text } from 'react-native';
import {
  AppRetainedConversationTab,
  rootTabPresentationGuards,
} from '../../routes/AppRetainedConversationTab';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { useRootTabPresentation } from '../../routes/RetainedRootTabPresentation';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import type { AppRootTab } from '../../navigation/rootTabs';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { openConversationToolLoadStore } from '../../storage/testSupport/conversationToolLoadFixture';
import * as handoff from '../dietDayHandoff';
import { DietHomeRoute } from '../DietHomeRoute';
import { TodayMealsSection } from '../TodayMealsSection';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import {
  createDietSession,
  DietRepositoryContext,
  DietSessionContext,
} from '../dietSession';
import { mealPhotoNative } from '../mealPhotoNative';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test.each([
  'exact-phone',
  'exact-duo',
  'changed-revision',
  'different-date',
  'retired-db',
  'locked',
  'data-cleared',
  'clear-before-publication',
  'lock-before-publication',
  'owner-before-publication',
  'deleted-after-publication',
] as const)(
  'only the exact first Diet transition uses the already committed day while the real writer is held: %s',
  async mode => {
    const store = await openConversationToolLoadStore();
    const fake = fakeNative();
    const session = createDietSession('2026-12-07');
    jest.mocked(mealPhotoNative).mockReturnValue(fake.native);
    const oldPhase = AppState.currentState;
    const oldWindow = Dimensions.get('window');
    const afterPublish = mode === 'deleted-after-publication';
    const exact = mode.startsWith('exact') || afterPublish;
    const beforePublish = mode.endsWith('before-publication');
    const taken = jest.spyOn(handoff, 'takeDietDay');
    Dimensions.set({
      window: { ...oldWindow, width: mode === 'exact-duo' ? 620 : 390 },
    });
    AppState.currentState = 'active';
    let available = true;
    let canonical = true;
    const losses = new Set<() => void>();
    const confirmAvailable = jest.fn(async () => available);
    const lock = () => {
      available = false;
      for (const loss of losses) loss();
    };
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => AppState.currentState === 'active',
      readAvailability: async () => available,
      confirmAvailable,
      subscribeToLoss(listener) {
        losses.add(listener);
        return () => losses.delete(listener);
      },
    });
    const access = {
      current: (owner: typeof store.database) =>
        canonical && owner === store.database,
      protection: createNativeProtectedDataWitness,
    };
    const open = async () => store.database;
    const repository = createDietRepository(open, fake.native, access);
    const photo = preparedPhoto('a');
    fake.store(photo.id);
    const drafts = [{ key: photo.id, photos: [photo] }];
    await repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      '2026-12-07T05:00:00.000Z',
    );
    const days = jest.spyOn(repository, 'loadDay');
    const recover = jest.spyOn(repository, 'recover');
    const controller = createNavigationController<AppNavigationRoute>('root');
    const actions: NavigationRouteActions<AppNavigationRoute> = {
      push: jest.fn(() => null),
      replace: jest.fn(() => null),
      onBack: jest.fn(async () => true),
      onHome: jest.fn(async () => true),
      route: controller.getSnapshot().currentRoute,
      registerLeaveState: () => () => undefined,
    };
    const active = { current: 'overview' as AppRootTab };
    const factory = () => repository;
    let interleaved = false;
    function Interleave() {
      useLayoutEffect(() => {
        if (!beforePublish || interleaved) return;
        interleaved = true;
        expect(taken.mock.results[0]?.value).toBeTruthy();
        if (mode === 'clear-before-publication') notifyLocalDataCleared();
        if (mode === 'owner-before-publication') canonical = false;
        if (mode === 'lock-before-publication') lock();
      }, []);
      return null;
    }
    function Diet() {
      const scene = useRootTabPresentation(actions);
      return (
        <>
          <DietHomeRoute actions={scene.actions} active={scene.visible} />
          <Interleave />
        </>
      );
    }
    function renderTab(tab: AppRootTab) {
      active.current = tab;
      let body: ReactNode = <Text>{tab}</Text>;
      if (tab === 'diet') body = <Diet />;
      if (tab === 'overview')
        body = <TodayMealsSection compact={false} onOpenDiet={jest.fn()} />;
      return (
        <DietRepositoryContext.Provider value={factory}>
          <DietSessionContext.Provider value={session}>
            <AppRetainedConversationTab
              actions={actions}
              activeTab={tab}
              conversationOnOverview
              {...rootTabPresentationGuards(
                controller,
                actions.route,
                active,
                false,
              )}
              renderConversation={(_, child) => child}
            >
              {body}
            </AppRetainedConversationTab>
          </DietSessionContext.Provider>
        </DietRepositoryContext.Provider>
      );
    }
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    let writer: Promise<unknown> | undefined;
    const ui = await render(renderTab('overview'));
    try {
      await waitFor(() => expect(confirmAvailable).toHaveBeenCalledTimes(1));
      await act(async () => recover.mock.results[0]?.value);
      expect(days).toHaveBeenCalledTimes(1);
      if (mode === 'different-date')
        await act(async () => session.update({ date: '2026-12-08' }));
      if (mode === 'retired-db') canonical = false;
      if (mode === 'data-cleared')
        await act(async () => notifyLocalDataCleared());
      if (mode === 'locked') lock();
      available = true;
      const { promise: entered, resolve: mark } = Promise.withResolvers<void>();
      writer = store.database.transaction(async tx => {
        await tx.execute(
          'UPDATE health_observations SET payload_json = payload_json',
        );
        mark();
        await held;
      });
      await entered;
      if (mode === 'changed-revision') await act(async () => session.changed());
      await ui.rerender(renderTab('diet'));
      const card = `diet-meal-card-meal-${photo.id}`;
      if (beforePublish) {
        expect(screen.queryByTestId(card)).toBeNull();
        expect(fake.native.photoFiles).not.toHaveBeenCalled();
        return;
      }
      if (exact) {
        expect(await screen.findByTestId(card)).toBeVisible();
        expect(days).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('diet-loading')).toBeNull();
        if (afterPublish) {
          await act(async () => notifyLocalSourceDeleted('local'));
          expect(screen.queryByTestId(card)).toBeNull();
          expect(screen.getByTestId('diet-load-error')).toBeVisible();
          expect(days).toHaveBeenCalledTimes(1);
          return;
        }
      } else {
        expect(await screen.findByTestId('diet-loading')).toBeVisible();
        expect(screen.queryByTestId(card)).toBeNull();
        // A genuine revision also refreshes the retained Overview producer.
        expect(days).toHaveBeenCalledTimes(mode === 'changed-revision' ? 3 : 2);
      }
      await act(async () => {
        release();
        await writer;
      });
      if (mode === 'retired-db') {
        expect(await screen.findByTestId('diet-load-error')).toBeVisible();
        expect(screen.queryByTestId(card)).toBeNull();
        canonical = true;
        await fireEvent.press(screen.getByTestId('diet-retry'));
      }
      if (mode === 'different-date')
        expect(await screen.findByTestId('diet-empty')).toBeVisible();
      else expect(await screen.findByTestId(card)).toBeVisible();
      const settledReads = days.mock.calls.length;
      await ui.rerender(renderTab('records'));
      await ui.rerender(renderTab('diet'));
      expect(days).toHaveBeenCalledTimes(settledReads);
    } finally {
      release();
      await writer;
      await ui.unmount();
      await store.f.close();
      taken.mockRestore();
      AppState.currentState = oldPhase;
      Dimensions.set({ window: oldWindow });
    }
  },
);
