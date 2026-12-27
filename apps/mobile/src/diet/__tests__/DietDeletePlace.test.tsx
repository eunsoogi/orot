import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Dimensions } from 'react-native';
import { NavigationActionBar } from '../../navigation/NavigationActionBar';
import { createNavigationController } from '../../navigation/navigationController';
import {
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../../navigation/navigationRootLayout';
import {
  expectSteadyDelete,
  measureBottomRow,
  pageActionPositions,
  type PageActionPositions,
} from '../../navigation/testSupport/pageActionPositions';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../../navigation/useNavigationPrimaryAction';
import type { NavigationGlassAction } from '../../navigation/NavigationGlassSurface';
import { duo } from '../testSupport/dietDuoSupport';
import { useDietHomeSidebar, useMealDetailSidebar } from '../useDietDuoSidebar';

/** The real Diet actions on the shared bar, while the state of the screen changes. */
const metrics = globalThis as typeof globalThis & {
  __OROT_TEST_PAGE_METRICS__?: null;
};
const original = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};
const resize = (size: Parameters<typeof Dimensions.set>[0]) =>
  act(async () => Dimensions.set(size));
beforeEach(() => {
  metrics.__OROT_TEST_PAGE_METRICS__ = null;
});
afterEach(async () => {
  await resize(original);
  delete metrics.__OROT_TEST_PAGE_METRICS__;
  jest.restoreAllMocks();
});

const none = () => {};
type State = { undo?: boolean; busy?: boolean };

function Selection({ undo = false, busy = false }: State) {
  useDietHomeSidebar({
    addBusy: false,
    onAdd: none,
    pendingUndo: undo,
    onUndo: none,
    exportRail: {
      selecting: true,
      canSelect: true,
      onSelect: none,
      meals: 1,
      photos: 1,
      exporting: busy,
      onExport: none,
      onCancel: none,
      canDelete: true,
      deleting: false,
      onDelete: none,
    },
  });
  return null;
}

function MealDetail({ busy = false }: State) {
  useMealDetailSidebar({
    editable: true,
    disabled: busy,
    deleting: busy,
    onDelete: none,
    exportRail: { photos: 1, disabled: busy, busy, onExport: none },
  });
  return null;
}

const controller = createNavigationController<'main' | 'detail'>('main');
const detail = createNavigationController<'main' | 'detail'>('main');
detail.push('detail');

function Page({
  layout,
  state,
  page,
}: {
  layout: NavigationRootLayout;
  state: State;
  page: 'selection' | 'detail';
}) {
  const { host, actions } = useNavigationPrimaryActionHost('diet');
  const selection = page === 'selection';
  return (
    <NavigationRootLayoutContext.Provider value={layout}>
      <NavigationPrimaryActionContext.Provider value={host}>
        {selection ? <Selection {...state} /> : <MealDetail {...state} />}
      </NavigationPrimaryActionContext.Provider>
      <NavigationActionBar
        controller={selection ? controller : detail}
        rootTabs={
          selection ? { activeTab: 'diet', onSelect: jest.fn() } : undefined
        }
        pageActions={actions}
        safeAreaHandledByParent
      />
    </NavigationRootLayoutContext.Provider>
  );
}

const states: readonly State[] = [
  {},
  { undo: true },
  { busy: true },
  { undo: true, busy: true },
  {},
];
const closeId = 'diet-export-cancel';
const shareId = 'diet-export-execute';
const deleteId = 'diet-export-delete';
const undoId = 'diet-undo-action';
const moreId = 'navigation-page-action-overflow';
const bottom = { placement: 'bottom', reservedRightWidth: 0 } as const;

async function walk(
  view: Awaited<ReturnType<typeof render>>,
  page: 'selection' | 'detail',
  layout: NavigationRootLayout,
  width: number,
) {
  const places: PageActionPositions[] = [];
  for (const state of states) {
    await view.rerender(<Page layout={layout} state={state} page={page} />);
    await measureBottomRow(width);
    places.push(pageActionPositions(width));
  }
  return places;
}

const shownIds = () =>
  (
    screen.getByTestId('navigation-page-action-surface').props
      .actions as readonly NavigationGlassAction[]
  ).map(action => action.testID);

test.each(['left', 'right'] as const)(
  'Undo never moves Delete at any height of the %s rail',
  async railSide => {
    const view = await render(
      <Page layout={duo} state={states[0]!} page="selection" />,
    );
    const seen = new Set<boolean>();
    for (let windowHeight = 560; windowHeight <= 780; windowHeight += 4) {
      const layout = { ...duo, railSide, windowHeight };
      const places = await walk(view, 'selection', layout, 466);
      const name = `${railSide} ${windowHeight}`;
      seen.add(expectSteadyDelete(places, deleteId, name));
      for (const place of places) {
        // The rail reads from the top: Close, Share, Delete.
        const order = Object.keys(place).filter(id =>
          [closeId, shareId, deleteId].includes(id),
        );
        expect([closeId, shareId, deleteId]).toEqual(
          expect.arrayContaining(order),
        );
        expect(order[0]).toBe(closeId);
        if (deleteId in place) expect(order.at(-1)).toBe(deleteId);
        expect(place[closeId]).toBe(places[0]![closeId]);
      }
    }
    expect([...seen].sort()).toEqual([false, true]);
  },
);

test('Undo never moves Delete at any width of the bottom row', async () => {
  const view = await render(
    <Page layout={bottom} state={states[0]!} page="selection" />,
  );
  for (let width = 320; width <= 960; width += 10) {
    const size = { width, height: 700, scale: 3, fontScale: 1 };
    await resize({ window: size, screen: size });
    const places = await walk(view, 'selection', bottom, width);
    expect(expectSteadyDelete(places, deleteId, `bottom ${width}`)).toBe(true);
    for (const place of places) {
      expect(Object.keys(place)[0]).toBe(closeId);
      expect(Object.keys(place).at(-1)).toBe(deleteId);
    }
  }
});

test('with room for three, Undo and Share wait in More between Close and Delete', async () => {
  const sheet = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(none);
  jest.spyOn(ActionSheetIOS, 'dismissActionSheet').mockImplementation(none);
  const layout = { ...duo, windowHeight: 0 };
  const view = await render(
    <Page layout={duo} state={states[0]!} page="selection" />,
  );
  // The first height where Close, Share and Delete are all direct.
  for (layout.windowHeight = 560; ; layout.windowHeight += 1) {
    await view.rerender(
      <Page layout={{ ...layout }} state={{}} page="selection" />,
    );
    if (shownIds().includes(deleteId)) break;
    expect(shownIds()).toEqual([closeId, moreId]);
  }
  expect(shownIds()).toEqual([closeId, shareId, deleteId]);
  await view.rerender(
    <Page layout={layout} state={{ undo: true }} page="selection" />,
  );
  expect(shownIds()).toEqual([closeId, moreId, deleteId]);
  await fireEvent.press(screen.getByTestId(moreId));
  expect(sheet.mock.calls[0]![0].options).toHaveLength(3);
  expect(sheet.mock.calls[0]![0].destructiveButtonIndex).toEqual([]);
  await view.rerender(
    <Page
      layout={{ ...layout, windowHeight: layout.windowHeight + 60 }}
      state={{ undo: true }}
      page="selection"
    />,
  );
  expect(shownIds()).toEqual([closeId, shareId, deleteId, undoId]);
});

test('meal detail keeps Delete in place while an action is busy or disabled', async () => {
  const view = await render(
    <Page layout={duo} state={states[0]!} page="detail" />,
  );
  for (const railSide of ['left', 'right'] as const)
    for (let windowHeight = 352; windowHeight <= 480; windowHeight += 4)
      expectSteadyDelete(
        await walk(view, 'detail', { ...duo, railSide, windowHeight }, 466),
        'diet-meal-delete',
        `${railSide} ${windowHeight}`,
      );
  for (const width of [320, 390, 466]) {
    const size = { width, height: 700, scale: 3, fontScale: 1 };
    await resize({ window: size, screen: size });
    const places = await walk(view, 'detail', bottom, width);
    expect(expectSteadyDelete(places, 'diet-meal-delete', `${width}`)).toBe(
      true,
    );
  }
});
