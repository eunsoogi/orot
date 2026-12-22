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
  pageActionPositions,
  type PageActionPositions,
} from '../../navigation/testSupport/pageActionPositions';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { ordinary } from '../../navigation/testSupport/physicalRailHarness';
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
  return { ...tall, windowBounds: bounds, viewportBounds: bounds };
};
const foldedDuo: NavigationGeometryPayload = { ...ordinary, hasHinge: true };

/** Saves one set of candidates, rejects the next, and records every position. */
async function walkReview(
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
  const steps: Record<string, PageActionPositions> = {};
  const record = async (name: string) => {
    await measureBottomRow(width);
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

test.each<
  [string, number, number, NavigationGeometryPayload | undefined, number]
>([
  ['the unfolded right rail', 951, 669, openGeometry, 38],
  ['an attached right rail', 880, 760, railWindow('right', 760), 20],
  ['an attached left rail', 880, 760, railWindow('left', 760), 20],
  ['the top row of an ordinary iPhone', 390, 760, ordinary, 8],
  ['the top row of a folded Duo', 390, 760, foldedDuo, 8],
  ['the bottom row before window geometry arrives', 390, 760, undefined, 30],
])(
  'Delete never moves on %s',
  async (_name, width, height, geometry, position) => {
    const steps = Object.values(await walkReview(width, height, geometry));
    expect(steps.map(step => Object.keys(step).length - 2)).toEqual(
      reviewCounts,
    );
    for (const step of steps) {
      expect(step[deleteId]).toBe(position);
      expect(step[exportId]).toBeGreaterThan(position);
      expect(Object.keys(step).filter(id => step[id]! < position + 44)).toEqual(
        [deleteId],
      );
    }
  },
);

test('the right rail keeps the other actions under Back, apart from Delete', async () => {
  const steps = await walkReview(951, 669, openGeometry);
  for (const step of Object.values(steps))
    expect(step[exportId]! - step[deleteId]!).toBeGreaterThan(120);
});

/**
 * Where not every action fits, More takes the end and Delete goes into it.
 * No other direct action may take that place.
 */
test.each<[string, number, number, NavigationGeometryPayload | undefined]>([
  ['a short right rail', 880, 340, railWindow('right', 340)],
  ['a short left rail', 880, 340, railWindow('left', 340)],
  ['a narrow bottom row', 320, 700, undefined],
])('only More can take the place of Delete on %s', async (_name, w, h, g) => {
  const steps = Object.values(await walkReview(w, h, g));
  const end = steps[0]![deleteId]!;
  expect(end).toBeDefined();
  expect(steps.some(step => moreId in step)).toBe(true);
  for (const step of steps) {
    const direct = deleteId in step;
    expect(moreId in step).toBe(!direct);
    expect(step[direct ? deleteId : moreId]).toBe(end);
  }
});
