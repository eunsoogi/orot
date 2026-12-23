import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { firstShortModal } from '../../layout/testSupport/firstShortModalGeometryFixture';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { navigationPageActionPlacement } from '../../navigation/navigationDuoGeometry';
import { reportRegisteredActionHeading } from '../../navigation/testSupport/registeredActionHeading';
import {
  genuineCompact,
  mountRegisteredDietRail,
  tallReading,
} from '../testSupport/dietRegisteredPageRailFixture';

async function measureCompactHeading(
  owner: Awaited<ReturnType<typeof mountRegisteredDietRail>>,
  frame: ReturnType<typeof genuineCompact>,
  page: 'home' | 'detail',
) {
  expect(owner.capture()).toMatchObject({ side: null, rail: [], top: [] });
  const pending = screen.getByTestId('navigation-direct-pending-dock');
  for (const id of owner.ids) {
    expect(within(pending).getByTestId(id)).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(screen.getAllByTestId(id)).toHaveLength(1);
  }
  await reportRegisteredActionHeading(
    frame.windowBounds.width,
    frame.windowBounds.height,
    page === 'home' ? 100 : 140,
  );
  const hosted = screen.getByTestId('navigation-hosted-route-actions');
  for (const id of owner.ids) {
    expect(within(hosted).getByTestId(id)).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(screen.getAllByTestId(id)).toHaveLength(1);
  }
  expect(screen.queryByTestId('navigation-direct-pending-dock')).toBeNull();
}

const routes = [
  ['home', 'left'],
  ['home', 'right'],
  ['detail', 'left'],
  ['detail', 'right'],
] as const;

test.each(routes)(
  'never floats %s actions above an attached short %s edge',
  async (page, side) => {
    const frame = firstShortModal(side);
    const owner = await mountRegisteredDietRail(page, frame);
    try {
      await owner.publish({ ...frame, hasHinge: false });
      await owner.settle();
      const attached = owner.capture();
      await owner.publish(genuineCompact(frame));
      await measureCompactHeading(owner, genuineCompact(frame), page);
      expect(owner.capture()).toMatchObject({
        side: null,
        top: owner.ids,
        count: [1, 1],
      });
      expect(attached).toMatchObject({ side: null, top: [], count: [1, 1] });
      await owner.verifyPreserved();
    } finally {
      await owner.close();
    }
  },
);

test.each(routes)(
  'retains the admitted %s actions in the same tall %s edge across a conflicting hinge reading',
  async (page, side) => {
    const frame = tallReading(side);
    const owner = await mountRegisteredDietRail(page, frame);
    try {
      await owner.publish(frame);
      await owner.settle();
      await waitFor(() => expect(owner.capture().rail).toEqual(owner.ids));
      const sideLayout = {
        side,
        rail: owner.ids,
        top: [],
        count: [1, 1],
        backOnRail: page === 'detail',
        hasSeparateBack: page === 'detail',
      };
      expect(owner.capture()).toEqual(sideLayout);
      await owner.publish({ ...frame, hasHinge: false });
      expect(owner.capture()).toEqual(sideLayout);
      if (page === 'home') {
        await fireEvent.press(screen.getByTestId('diet-export-select'));
        await fireEvent.press(await screen.findByTestId('diet-export-cancel'));
        expect(owner.capture()).toEqual(sideLayout);
      }
      await owner.publish(frame);
      expect(owner.capture()).toEqual(sideLayout);
      await owner.publish(genuineCompact(frame));
      await measureCompactHeading(owner, genuineCompact(frame), page);
      expect(owner.capture()).toMatchObject({
        side: null,
        top: owner.ids,
        rail: [],
        count: [1, 1],
        hasSeparateBack: false,
      });
      await owner.verifyPreserved();
    } finally {
      await owner.close();
    }
  },
);

test.each([
  'fresh',
  'moved-window',
  'changed-receipt',
  'keyboard',
  'scope',
  'reattach-same-window',
] as const)(
  'does not admit a tall side with false hinge in the %s case',
  async invalid => {
    const frame = tallReading('right');
    const ambiguous = { ...frame, hasHinge: false };
    const owner = await mountRegisteredDietRail('home', frame);
    try {
      if (invalid !== 'fresh') {
        await owner.publish(frame);
        await owner.settle();
        await waitFor(() => expect(owner.capture().rail).toEqual(owner.ids));
      }
      if (invalid === 'scope') {
        await owner.publish(ambiguous);
        expect(owner.capture().rail).toEqual(owner.ids);
        await owner.changeRoot();
        await owner.settle();
      } else if (invalid === 'reattach-same-window') {
        await owner.publishBatch(
          { windowDetached: frame.windowObservationID },
          ambiguous,
        );
      } else {
        await owner.publish({
          ...ambiguous,
          ...(invalid === 'moved-window'
            ? { windowObservationID: '988f7077-0a48-41cf-96ea-eeec79d7cf18' }
            : {}),
          ...(invalid === 'changed-receipt'
            ? { attachedRailReceipt: '8708d605-614d-4571-8119-ddb28251136d' }
            : {}),
          ...(invalid === 'keyboard'
            ? { dockedKeyboardFrame: { x: 0, y: 231, width: 669, height: 720 } }
            : {}),
        });
        await owner.settle();
      }
      expect(owner.capture()).toMatchObject({ side: null, rail: [], top: [] });
      // A captured old shape cannot revive a retired layout just by replay.
      await owner.publish(ambiguous);
      expect(owner.capture()).toMatchObject({ side: null, rail: [], top: [] });
      await owner.publish(genuineCompact(frame));
      await measureCompactHeading(owner, genuineCompact(frame), 'home');
      expect(owner.capture()).toMatchObject({ side: null, top: owner.ids });
      await owner.verifyPreserved();
    } finally {
      await owner.close();
    }
  },
);

test.each(['left', 'right'] as const)(
  'distinguishes actual %s occupancy from missing or out-of-viewport geometry',
  side => {
    const short = firstShortModal(side);
    const tall = tallReading(side);
    const place = (
      payload: Parameters<typeof createNavigationGeometrySnapshot>[0],
    ) =>
      navigationPageActionPlacement(
        createNavigationGeometrySnapshot(payload),
        'bottom',
        'all',
      );
    expect(place(short)).toBe('contextual');
    expect(place({ ...short, hasHinge: false })).toBe('contextual');
    expect(place({ ...tall, hasHinge: false })).toBe('contextual');
    expect(
      place({ ...short, hasHinge: false, attachedRailReceipt: undefined }),
    ).toBe('header');
    expect(
      place({
        ...short,
        hasHinge: false,
        viewportBounds: { x: 90, y: 0, width: 700, height: 760 },
      }),
    ).toBe('header');
    expect(place(genuineCompact(short))).toBe('header');
  },
);
