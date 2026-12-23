import '../../../test-support/mocks/safeArea';
import {
  deleteId,
  exportId,
  installRecordingReviewPrompts,
  reviewService,
  setTitleEligible,
  settleReview,
} from '../testSupport/recordingReviewActionFixture';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { pending } from '../../encounterReview/testSupport/pending';
import { tallModalPresenter } from '../../layout/testSupport/firstShortModalGeometryFixture';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import {
  measureBottomRow,
  pageActionLayout,
  pageActionPositions,
  type PageActionPositions,
} from '../../navigation/testSupport/pageActionPositions';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { ordinary } from '../../navigation/testSupport/physicalRailHarness';
import { reportRegisteredActionHeading } from '../../navigation/testSupport/registeredActionHeading';
import { RecordingReviewRoute } from '../RecordingReviewRoute';

installRecordingReviewPrompts();
const metrics = globalThis as typeof globalThis & {
  __OROT_TEST_PAGE_METRICS__?: null;
};
const original = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};
beforeEach(() => {
  // The shared adapter guesses text widths; page actions are 48pt icons in UIKit.
  metrics.__OROT_TEST_PAGE_METRICS__ = null;
  setTitleEligible(false);
});
afterEach(() => {
  Dimensions.set(original);
  delete metrics.__OROT_TEST_PAGE_METRICS__;
});

const moreId = 'navigation-page-action-overflow';
const railWindow = (side: 'left' | 'right', height: number) => {
  const tall = tallModalPresenter(side);
  const bounds = { ...tall.windowBounds, height };
  // A landscape window resolves its rail side from the larger safe area edge.
  const safeAreaInsets = { ...tall.safeAreaInsets, [side]: 84 };
  return {
    ...tall,
    safeAreaInsets,
    windowBounds: bounds,
    viewportBounds: bounds,
  };
};
const foldedDuo: NavigationGeometryPayload = { ...ordinary, hasHinge: true };

/** Saves one set of candidates, rejects the next, and records every position. */
async function walkReview(
  layout: ReturnType<typeof pageActionLayout>,
  width: number,
  height: number,
  geometry: NavigationGeometryPayload | undefined,
) {
  const size = { width, height, scale: 3, fontScale: 1 };
  Dimensions.set({ window: size, screen: size });
  const decide = jest.spyOn(reviewService, 'decide');
  const controller = createNavigationController<'root' | 'review'>('root');
  controller.push('review');
  await render(
    <NavigationRouteAdapter controller={controller} compactChrome>
      {({ route, ownership }) =>
        route.name === 'review' ? (
          <RecordingReviewRoute
            reviewService={reviewService}
            routeOwner={ownership}
          />
        ) : null
      }
    </NavigationRouteAdapter>,
  );
  if (geometry)
    await fireEvent(
      screen
        .getAllByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        })
        .at(-1)!,
      'geometryChange',
      { nativeEvent: geometry },
    );
  if (layout === 'top') {
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    await reportRegisteredActionHeading(width, height, 75);
  }
  const steps: Record<string, PageActionPositions> = {};
  const record = async (name: string) => {
    await measureBottomRow(width);
    expect(pageActionLayout()).toBe(layout);
    steps[name] = pageActionPositions(width);
  };
  await record('loading');
  await settleReview('restore', { status: 'idle' });
  await record('ready');
  await fireEvent.press(screen.getByTestId('encounter-start'));
  await record('running');
  await settleReview('start', { status: 'unavailable' });
  await record('failed');
  await fireEvent.press(screen.getByTestId('encounter-start'));
  await record('running again');
  await settleReview('start', { status: 'pending', pending });
  await record('candidates');
  await fireEvent.press(screen.getByTestId('encounter-save'));
  await record('saving');
  await settleReview('decide', { status: 'saved', recordIds: ['saved'] });
  await record('saved');
  await fireEvent.press(screen.getByTestId('encounter-start'));
  await record('running a third time');
  await settleReview('start', { status: 'pending', pending });
  await record('new candidates');
  await fireEvent.press(screen.getByTestId('encounter-deny'));
  await record('rejecting');
  await settleReview('decide', { status: 'denied' });
  await record('rejected');
  expect(decide.mock.calls.map(([, { decision }]) => decision)).toEqual([
    'approve',
    'deny',
  ]);
  return steps;
}

const reviewCounts = [0, 1, 1, 2, 1, 2, 1, 1, 1, 2, 1, 1];

type Layout = Parameters<typeof walkReview>;

test.each<[string, number, ...Layout]>([
  ['the unfolded right rail', 38, 'right', 951, 669, openGeometry],
  ['an attached right rail', 20, 'right', 880, 760, railWindow('right', 760)],
  ['the left rail of a split window', 38, 'left', 469, 669, leftSplitGeometry],
  ['an attached left rail', 20, 'left', 880, 760, railWindow('left', 760)],
  ['the top row of an ordinary iPhone', 20, 'top', 390, 760, ordinary],
  ['the top row of a folded Duo', 20, 'top', 390, 760, foldedDuo],
  ['the bottom row before geometry arrives', 30, 'bottom', 390, 760, undefined],
])('Delete never moves on %s', async (_name, position, ...layout) => {
  const steps = Object.values(await walkReview(...layout));
  expect(steps.map(step => Object.keys(step).length - 2)).toEqual(reviewCounts);
  for (const step of steps) {
    expect(step[deleteId]).toBe(position);
    expect(step[exportId]).toBeGreaterThan(position);
    expect(Object.keys(step).filter(id => step[id]! < position + 44)).toEqual([
      deleteId,
    ]);
  }
});

test('the right rail keeps the other actions under Back, apart from Delete', async () => {
  const steps = await walkReview('right', 951, 669, openGeometry);
  for (const step of Object.values(steps))
    expect(step[exportId]! - step[deleteId]!).toBeGreaterThan(120);
});

/**
 * Where not every action fits, More takes the end and Delete goes into it.
 * No other direct action may take that place.
 */
test.each<[string, ...Layout]>([
  ['a short right rail', 'right', 880, 340, railWindow('right', 340)],
  ['a short left rail', 'left', 880, 340, railWindow('left', 340)],
  ['a narrow bottom row', 'bottom', 320, 700, undefined],
])('only More can take the place of Delete on %s', async (_name, ...layout) => {
  const steps = Object.values(await walkReview(...layout));
  const end = steps[0]![deleteId]!;
  expect(end).toBeDefined();
  expect(steps.some(step => moreId in step)).toBe(true);
  for (const step of steps) {
    const direct = deleteId in step;
    expect(moreId in step).toBe(!direct);
    expect(step[direct ? deleteId : moreId]).toBe(end);
  }
});
