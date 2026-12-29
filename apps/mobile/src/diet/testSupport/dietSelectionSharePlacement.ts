import { act, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';

export const dock = () =>
  screen.queryByTestId('navigation-page-action-surface') ??
  screen.getByTestId('navigation-right-rail');
export const pageActions = () =>
  dock().props.actions.filter((action: { id: string }) =>
    action.id.startsWith('page:'),
  );
let receiptOrder = 0;
export async function settleDirectRail() {
  const surface = dock();
  if (
    surface.props.scrollRailPlan &&
    !surface.props.shortRailMountRequest.granted
  ) {
    await reportShortRailMount(surface, true, ++receiptOrder);
    expect(dock().props.shortRailMountRequest.granted).toBe(true);
  }
}
export const card = () => screen.getByTestId(/^diet-meal-card-meal/);

/** Order, frames and neighbours of the actions as the native dock receives them. */
export function placement() {
  const {
    layoutMode,
    railTopInset,
    railBottomInset,
    railRightInset,
    scrollRailPlan,
  } = dock().props;
  const actions = pageActions();
  const buttons = within(dock()).getAllByRole('button');
  const spoken = buttons.filter(button =>
    actions.some(
      (action: { testID?: string }) => action.testID === button.props.testID,
    ),
  );
  return {
    order: actions.map((action: { id: string }) => action.id),
    // VoiceOver follows the mounted order.
    spoken: spoken.map(button => button.props.testID),
    pages: scrollRailPlan?.pages,
    clip: scrollRailPlan?.clip,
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

export const invokeShare = async () => {
  await settleDirectRail();
  return act(async () => {
    const { onAction, railActionOwner } = dock().props;
    onAction({
      nativeEvent: { id: 'page:diet-export-execute', railActionOwner },
    });
  });
};

/** A same-window sheet observation cannot change a positively mounted lease. */
export async function expectSharePulse(
  publish: () => Promise<unknown>,
  before: ReturnType<typeof placement>,
) {
  const receipt = dock().props.shortRailMountRequest;
  await publish();
  expect(dock().props.shortRailMountRequest).toEqual(receipt);
  if (receipt) expect(receipt.granted).toBe(true);
  expect(placement()).toEqual(before);
}

export function expectLandscapeRail(order: readonly string[]) {
  const { scrollRailPlan, shortRailMountRequest, railAvailableHeight } =
    dock().props;
  expect(railAvailableHeight).toBe(466);
  expect(scrollRailPlan).toMatchObject({ side: 'right', clip: { x: 606 } });
  expect(scrollRailPlan.clip.y).toBeGreaterThanOrEqual(128);
  expect(scrollRailPlan.clip.height).toBeGreaterThanOrEqual(44);
  expect(shortRailMountRequest.granted).toBe(true);
  expect(
    scrollRailPlan.pages.flat().filter((id: string) => id.startsWith('page:')),
  ).toEqual(order);
  expect(screen.queryByTestId('navigation-page-action-surface')).toBeNull();
  expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
}
