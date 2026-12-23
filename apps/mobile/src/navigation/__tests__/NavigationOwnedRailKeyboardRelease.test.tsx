import '../../../test-support/mocks/safeArea';
import { fireEvent, screen, within } from '@testing-library/react-native';
import {
  attached,
  keyboardBelow,
  mountRailActions,
  ordinary,
} from '../testSupport/physicalRailHarness';

const rail = 'navigation-right-rail';
const pages = 'navigation-page-action-surface';
const top = 'navigation-top-chrome';

async function mountContractedRail(side: 'left' | 'right') {
  const h = await mountRailActions();
  const folded = {
    ...ordinary,
    windowBounds: { ...ordinary.windowBounds, width: 430 },
  };
  const full = attached(side, folded);
  const keyboard = keyboardBelow(folded, 166);
  const short = {
    ...full,
    attachedRailReceipt: 'a13f06e4-a066-45a9-a2ad-72c11a98ecdb',
    dockedKeyboardFrame: keyboard,
    navigationFrame: { ...full.navigationFrame, y: 76, height: 48 },
  };
  await h.report(full);
  await h.measureViewport(
    folded.windowBounds.width,
    folded.windowBounds.height,
  );
  expect(screen.getByTestId(pages)).toHaveProp('layoutMode', side);

  await h.resizeForKeyboard(keyboard.height);
  await h.report(short);
  await h.measureViewport(folded.windowBounds.width, keyboard.y);
  expect(screen.getByTestId(rail)).toHaveProp('layoutMode', side);
  return { h, folded, full, short };
}

async function expectMeasuredCompactRecovery(
  h: Awaited<ReturnType<typeof mountRailActions>>,
  folded: typeof ordinary,
) {
  // These raw bodies supply no registered title clearance.
  // A fresh non-rail measurement may recover the direct dock, not fake a top band.
  await h.resizeForKeyboard(0);
  await h.report(folded);
  await h.measureViewport(
    folded.windowBounds.width,
    folded.windowBounds.height,
  );
  expect(screen.queryByTestId(rail)).toBeNull();
  expect(screen.queryByTestId(top)).toBeNull();
  const pending = within(screen.getByTestId('navigation-direct-pending-dock'));
  for (const id of [
    'fixture-add',
    'fixture-save',
    'fixture-delete',
    'fixture-voice',
  ]) {
    expect(pending.getByTestId(id)).toBeVisible();
    expect(screen.getAllByTestId(id)).toHaveLength(1);
  }
  expect(pending.getByTestId('fixture-voice')).toBeDisabled();
  await fireEvent.press(pending.getByTestId('fixture-add'));
  expect(h.onAdd).toHaveBeenCalledTimes(1);
}

test.each(['left', 'right'] as const)(
  'keeps the proven %s sidebar through keyboard release and the next full measurement',
  async side => {
    const { h, folded, full, short } = await mountContractedRail(side);
    await h.report({ ...short, dockedKeyboardFrame: undefined });
    expect(screen.getByTestId(rail)).toHaveProp('layoutMode', side);
    expect(screen.queryByTestId(top)).toBeNull();

    await h.resizeForKeyboard(0);
    await h.report({
      ...short,
      dockedKeyboardFrame: undefined,
      navigationFrame: undefined,
      navigationSide: undefined,
      navigationWidth: undefined,
      attachedRailReceipt: undefined,
    });
    expect(screen.getByTestId(pages)).toHaveProp('layoutMode', side);
    expect(screen.queryByTestId(top)).toBeNull();

    await h.measureViewport(
      folded.windowBounds.width,
      folded.windowBounds.height,
    );
    await h.report(full);
    expect(screen.getByTestId(pages)).toHaveProp('layoutMode', side);
    expect(screen.getByTestId('rail-test-body')).toBeVisible();
  },
);

test.each([
  [
    'moves the contour',
    { navigationFrame: { x: 370, y: 88, width: 48, height: 48 } },
  ],
  [
    'replaces the window',
    { windowObservationID: '74e9d247-3fa8-48b8-b191-b410e8735380' },
  ],
  ['declares ordinary device', { hasHinge: false }],
  [
    'reports a true top band',
    { systemTopBarFrame: { x: 0, y: 0, width: 430, height: 28 } },
  ],
  ['reports bottom controls', { navigationSide: 'bottom' }],
] as const)(
  'does not retain the previous rail when the new measurement %s',
  async (_, change) => {
    const { h, folded, short } = await mountContractedRail('right');
    const prior = screen.getByTestId(rail).props;
    await h.report({ ...short, dockedKeyboardFrame: undefined, ...change });
    expect(screen.queryByTestId(rail)).toBeNull();
    expect(screen.queryByTestId(top)).toBeNull();
    prior.onAction({
      nativeEvent: { id: 'page:add', railActionOwner: prior.railActionOwner },
    });
    expect(h.onAdd).not.toHaveBeenCalled();
    await expectMeasuredCompactRecovery(h, folded);
  },
);

test('a changed contour carrying the prior full-frame receipt never authorizes contraction', async () => {
  const h = await mountRailActions();
  const folded = {
    ...ordinary,
    windowBounds: { ...ordinary.windowBounds, width: 430 },
  };
  const full = attached('right', folded);
  const keyboard = keyboardBelow(folded, 166);
  await h.report(full);
  await h.resizeForKeyboard(keyboard.height);
  await h.report({
    ...full,
    dockedKeyboardFrame: keyboard,
    navigationFrame: { ...full.navigationFrame, y: 76, height: 48 },
  });
  expect(screen.queryByTestId(rail)).toBeNull();
  expect(screen.queryByTestId(top)).toBeNull();
  await expectMeasuredCompactRecovery(h, folded);
});
