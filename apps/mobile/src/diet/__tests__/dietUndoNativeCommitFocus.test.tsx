import { act, render, screen } from '@testing-library/react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useSyncExternalStore } from 'react';
import { View } from 'react-native';
import type { NavigationRoute } from '../../navigation/navigationController';
import {
  createNativeRemovalView,
  NativeRemovalViewContext,
} from '../../navigation/navigationNativeRemovalView';
import type { NativeRouteParamList } from '../../navigation/nativeRouteRegistry';
import { useNativeRouteRemoval } from '../../navigation/useNativeRouteRemoval';
import { DIET_UNDO_MS, startMealUndo } from '../dietUndo';
import { useDietUndoRemovalFocus } from '../dietUndoRemovalFocus';
import { saveDuoMeal } from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { useDietUndoFocus } from '../useDietUndoFocus';
const home = { key: 'home-instance', name: 'diet' };
const child = { key: 'deleted-instance', name: 'diet-meal' };
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
});
afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});
async function setup(
  onFailed: () => void = () => {
    throw new Error('Unexpected synthetic Undo failure');
  },
) {
  const mealId = await saveDuoMeal(fixture);
  const { repository, session } = fixture;
  await repository.deleteMeal(mealId, '2026-12-07T05:00:00.000Z');
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask'] });
  const view = createNativeRemovalView();
  const native = { keys: [home.key, child.key] };
  const navigationRef = {
    getRootState: () => ({
      routes: native.keys.map(routeKey => ({ params: { routeKey } })),
    }),
    dispatch: jest.fn(),
  } as unknown as NavigationContainerRefWithCurrent<NativeRouteParamList>;
  let removal!: ReturnType<typeof useNativeRouteRemoval<string>>;
  let arm!: ReturnType<typeof useDietUndoRemovalFocus>;
  let focus!: ReturnType<typeof useDietUndoFocus>;
  function Screen({
    routes,
    nativeRevision,
    settledRevision,
    hasCard,
  }: {
    routes: readonly NavigationRoute<string>[];
    nativeRevision: number;
    settledRevision?: number;
    hasCard?: boolean;
  }) {
    arm = useDietUndoRemovalFocus();
    removal = useNativeRouteRemoval({
      navigationRef,
      routes,
      ready: true,
      nativeRevision,
      reduceMotion: false,
      onNativeRouteRemovalComplete: view.complete,
    });
    const state = useSyncExternalStore(session.subscribe, session.getState);
    focus = useDietUndoFocus({
      session,
      repository,
      pendingUndo: state.pendingUndoMealId,
      date: state.date,
      settledRevision,
      meals: hasCard ? [{ meal: { id: mealId } }] : [],
      onFailed,
    });
    const card = focus.cardFocusKey(mealId);
    return (
      <>
        {focus.titleFocusKey ? <View testID="title-focus-request" /> : null}
        {hasCard && card ? <View testID="card-focus-request" /> : null}
      </>
    );
  }
  const draw = (
    removed: boolean,
    committed = false,
    settledRevision?: number,
    hasCard?: boolean,
  ) => (
    <NativeRemovalViewContext.Provider value={view}>
      <Screen
        routes={removed ? [home] : [home, child]}
        nativeRevision={Number(committed)}
        settledRevision={settledRevision}
        hasCard={hasCard}
      />
    </NativeRemovalViewContext.Provider>
  );
  const mounted = await render(draw(false));
  await act(async () => {
    arm(session, child.key, mealId);
    startMealUndo(session, repository, mealId);
  });
  const logicalPop = async () => {
    await mounted.rerender(draw(true));
    await act(async () => removal.trackRemovedRoutes(native.keys, [home.key]));
  };
  const commit = async () => {
    native.keys = [home.key];
    await mounted.rerender(draw(true, true));
  };
  return {
    draw,
    mounted,
    arm,
    view,
    mealId,
    logicalPop,
    commit,
    removal: () => removal,
    focus: () => focus,
  };
}
test.each([true, false])(
  'expired Undo waits for committed pop (closing side %s)',
  async closing => {
    const host = await setup();
    await host.logicalPop();
    await act(async () => {
      jest.advanceTimersByTime(DIET_UNDO_MS);
      host.removal().markNativeTransitionComplete('foreign-instance', true);
    });
    expect(screen.queryByTestId('title-focus-request')).toBeNull();
    await act(async () =>
      host
        .removal()
        .markNativeTransitionComplete(closing ? child.key : home.key, closing),
    );
    expect(screen.queryByTestId('title-focus-request')).toBeNull();
    await host.commit();
    expect(screen.getByTestId('title-focus-request')).toBeVisible();
  },
);
test.each([true, false])(
  'Undo waits for its settled list and focuses the card only if present (%s)',
  async hasCard => {
    const host = await setup();
    await host.logicalPop();
    await act(async () =>
      host.removal().markNativeTransitionComplete(child.key, true),
    );
    await host.commit();
    const undo = host.focus().undo;
    const { repository, session } = fixture;
    const restore = repository.undoDelete.bind(repository);
    const gate = Promise.withResolvers<void>();
    const dbUndo = jest
      .spyOn(repository, 'undoDelete')
      .mockImplementationOnce(id => gate.promise.then(() => restore(id)));
    let attempted!: Promise<void>;
    await act(async () => {
      attempted = undo();
      session.changed();
      await undo();
    });
    const stale = session.getState().revision;
    await host.mounted.rerender(host.draw(true, true, stale, false));
    gate.resolve();
    await act(async () => attempted);
    expect(dbUndo).toHaveBeenCalledTimes(1);
    expect(await fixture.repository.readMeal(host.mealId)).not.toBeNull();
    expect(screen.queryByTestId(/^(title|card)-focus-request$/)).toBeNull();
    const revision = session.getState().revision;
    await host.mounted.rerender(host.draw(true, true, revision, hasCard));
    const target = hasCard ? 'card-focus-request' : 'title-focus-request';
    expect(screen.getByTestId(target)).toBeVisible();
    if (!hasCard) {
      await host.mounted.rerender(host.draw(true, true, revision + 1, true));
      expect(screen.queryByTestId('card-focus-request')).toBeNull();
    }
    dbUndo.mockRestore();
  },
);
test('a superseded callback cannot undo a new offer for the same meal', async () => {
  const host = await setup();
  const staleUndo = host.focus().undo;
  const dbUndo = jest.spyOn(fixture.repository, 'undoDelete');
  await act(async () => {
    fixture.session.update({ pendingUndoMealId: null });
    startMealUndo(fixture.session, fixture.repository, host.mealId);
    await staleUndo();
  });
  expect(dbUndo).not.toHaveBeenCalled();
  expect(fixture.session.getState().pendingUndoMealId).toBe(host.mealId);
  await act(async () => host.focus().undo());
  expect(dbUndo).toHaveBeenCalledTimes(1);
  dbUndo.mockRestore();
});
test('a second deletion of the same restored meal has its own expiry focus', async () => {
  const host = await setup();
  await host.logicalPop();
  await act(async () =>
    host.removal().markNativeTransitionComplete(child.key, true),
  );
  await host.commit();
  await act(async () => host.focus().undo());
  expect(await fixture.repository.readMeal(host.mealId)).not.toBeNull();
  const { repository, session } = fixture;
  await repository.deleteMeal(host.mealId, '2026-12-07T05:00:01.000Z');
  await act(async () => {
    host.arm(session, 'second-deleted-instance', host.mealId);
    startMealUndo(session, repository, host.mealId);
  });
  await act(async () => jest.advanceTimersByTime(DIET_UNDO_MS));
  expect(screen.queryByTestId('title-focus-request')).toBeNull();
  await act(async () => host.view.complete('second-deleted-instance'));
  expect(screen.getByTestId('title-focus-request')).toBeVisible();
});
test('expired failed Undo waits for the original committed pop before focusing title', async () => {
  const onFailed = jest.fn<void, []>();
  const host = await setup(onFailed);
  let rejectRestore!: (reason: Error) => void;
  const restore = new Promise<void>((_, reject) => {
    rejectRestore = reject;
  });
  const dbUndo = jest
    .spyOn(fixture.repository, 'undoDelete')
    .mockReturnValueOnce(restore);
  await host.logicalPop();
  let attempted!: Promise<void>;
  await act(async () => {
    attempted = host.focus().undo();
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  expect(dbUndo).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('title-focus-request')).toBeNull();
  await act(async () => {
    rejectRestore(new Error('Synthetic Undo write failed'));
    await attempted;
  });
  expect(onFailed).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('title-focus-request')).toBeNull();
  await act(async () =>
    host.removal().markNativeTransitionComplete(child.key, true),
  );
  expect(screen.queryByTestId('title-focus-request')).toBeNull();
  await host.commit();
  expect(screen.getByTestId('title-focus-request')).toBeVisible();
});
