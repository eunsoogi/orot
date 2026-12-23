import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  mountRegisteredDietRail,
  tallReading,
} from '../testSupport/dietRegisteredPageRailFixture';

/** The page below the system share sheet. Synthetic meals and window readings only. */
jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => true),
}));

const margins = { top: 0, right: 0, bottom: 0, left: 0 };
const window = { x: 0, y: 0, width: 466, height: 678 };
type Outcome = { status: 'cancelled' | 'completed'; missing: 0 };

/** A folded portrait Duo whose status column ends at `statusBottom`. */
function portrait(statusBottom: number, left = 382) {
  return {
    ...tallReading('right'),
    windowBounds: window,
    viewportBounds: window,
    safeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
    navigationFrame: { x: 394, y: 480, width: 48, height: 160 },
    reservedRegions: [
      {
        id: 'status',
        kind: 'occlusion' as const,
        frame: { x: left, y: 0, width: 466 - left, height: statusBottom },
        margins,
        isActive: true,
      },
    ],
  };
}

/**
 * A shorter and wider status region. At 172 points it puts Settings and the first
 * action where the reported screen showed them; it is not a device recording.
 */
const underSheet = (statusBottom: number) => ({
  ...portrait(statusBottom, 216),
  systemSheetPresented: true,
});

const dock = () => screen.getByTestId('navigation-page-action-surface');
const card = () => screen.getByTestId(/^diet-meal-card-meal/);

/** Order, frames and neighbours of the actions as the native dock receives them. */
function placement() {
  const { actions, layoutMode, railTopInset, railBottomInset, railRightInset } =
    dock().props;
  const buttons = within(dock()).getAllByRole('button');
  return {
    order: actions.map((action: { id: string }) => action.id),
    // VoiceOver follows the mounted order.
    spoken: buttons.map(button => button.props.testID),
    layoutMode,
    railTopInset,
    railBottomInset,
    railRightInset,
    settings: StyleSheet.flatten(
      screen.getByTestId('navigation-floating-settings').props.style,
    ),
    tabs: screen.getByTestId('navigation-right-rail').props.railTopInset,
    content: StyleSheet.flatten(
      screen.getByTestId('navigation-content-region').props.style,
    ),
  };
}

async function selectMeal(statusBottom: number) {
  const reading = portrait(statusBottom);
  const owner = await mountRegisteredDietRail('home', reading);
  await owner.publish(reading);
  await owner.settle();
  await waitFor(() =>
    expect(
      dock().props.actions.find(
        (action: { id: string }) => action.id === 'page:diet-export-select',
      )?.disabled,
    ).toBe(false),
  );
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  await fireEvent.press(card());
  expect(card()).toBeSelected();
  return { owner, reading };
}

function holdShare() {
  let finish: (outcome: Outcome) => void = () => undefined;
  const share = jest.mocked(mealPhotoNative()!.exportStampedPhotos);
  share.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  return { share, finish: (outcome: Outcome) => finish(outcome) };
}

const invokeShare = () =>
  act(async () => {
    const { onAction, railActionOwner } = dock().props;
    onAction({
      nativeEvent: { id: 'page:diet-export-execute', railActionOwner },
    });
  });

const everyAction = [
  'page:diet-export-cancel',
  'page:diet-export-execute',
  'page:diet-export-delete',
];

describe.each([
  ['room for every action', 258, everyAction],
  ['too little room', 330, ['page:diet-export-cancel', 'page:overflow']],
] as const)('with %s', (_, statusBottom, order) => {
  test.each(['cancelled', 'completed'] as const)(
    'actions stay in place from Share until the sheet is %s',
    async status => {
      const { owner, reading } = await selectMeal(statusBottom);
      try {
        const before = placement();
        expect(before.order).toEqual(order);
        expect(before.spoken).toHaveLength(order.length);
        expect(before.spoken[0]).toBe('diet-export-cancel');
        expect(before.railTopInset).toBeGreaterThanOrEqual(statusBottom);

        const { share, finish } = holdShare();
        await invokeShare();
        await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
        // Every direct selection action is disabled in its own place.
        expect(
          dock()
            .props.actions.filter(
              (action: { id: string }) => action.id !== 'page:overflow',
            )
            .every((action: { disabled?: boolean }) => action.disabled),
        ).toBe(true);
        expect(placement()).toEqual(before);

        // UIKit reports more than once while the sheet opens, stays and closes.
        for (const height of [220, 172, 172, 220]) {
          await owner.publish(underSheet(height));
          expect(placement()).toEqual(before);
        }
        expect(card()).toBeSelected();

        await act(async () => finish({ status, missing: 0 }));
        if (status === 'completed') {
          await waitFor(() =>
            expect(placement().order).toEqual([
              'page:diet-add',
              'page:diet-export-select',
            ]),
          );
          expect(placement().railTopInset).toBe(before.railTopInset);
          await owner.publish(reading);
          await fireEvent.press(screen.getByTestId('diet-export-select'));
          await fireEvent.press(card());
        } else {
          await waitFor(() =>
            expect(dock().props.actions[0]).toMatchObject({ disabled: false }),
          );
          expect(placement()).toEqual(before);
          expect(card()).toBeSelected();
          await owner.publish(reading);
        }
        expect(placement()).toEqual(before);
        await owner.verifyPreserved();
      } finally {
        await owner.close();
      }
    },
  );
});

test('rotation still moves the actions while the sheet is shown', async () => {
  const { owner, reading } = await selectMeal(258);
  try {
    await owner.publish(underSheet(172));
    const before = placement();
    const landscape = { x: 0, y: 0, width: 678, height: 466 };
    await owner.publish({
      ...underSheet(172),
      windowBounds: landscape,
      viewportBounds: landscape,
      navigationFrame: { x: 606, y: 268, width: 48, height: 160 },
      reservedRegions: [
        {
          ...reading.reservedRegions[0]!,
          frame: { x: 594, y: 0, width: 84, height: 124 },
        },
      ],
    });
    expect(dock().props.railAvailableHeight).toBe(466);
    expect(dock().props.railTopInset).toBe(128);
    expect(placement().order[0]).toBe('page:diet-export-cancel');
    await owner.publish(reading);
    expect(placement()).toEqual(before);
  } finally {
    await owner.close();
  }
});

test('a status region that really changed applies once the sheet is gone', async () => {
  const { owner } = await selectMeal(258);
  try {
    await owner.publish(underSheet(172));
    await owner.publish(portrait(188));
    expect(dock().props.railTopInset).toBe(192);
    expect(placement().order).toEqual(everyAction);
  } finally {
    await owner.close();
  }
});

test('add and share reach the native dock without accent colour', async () => {
  const accents = () =>
    dock()
      .props.actions.filter((action: { primary?: boolean }) => action.primary)
      .map((action: { id: string }) => action.id);
  const { owner } = await selectMeal(258);
  try {
    expect(placement().order).toEqual(everyAction);
    expect(accents()).toEqual([]);
    await fireEvent.press(screen.getByTestId('diet-export-cancel'));
    expect(placement().order[0]).toBe('page:diet-add');
    expect(accents()).toEqual([]);
  } finally {
    await owner.close();
  }
});
