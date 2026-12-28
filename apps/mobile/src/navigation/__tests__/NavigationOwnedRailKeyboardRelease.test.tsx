import '../../../test-support/mocks/safeArea';
import { screen } from '@testing-library/react-native';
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
    const { h, short } = await mountContractedRail('right');
    await h.report({ ...short, dockedKeyboardFrame: undefined, ...change });
    expect(screen.queryByTestId(rail)).toBeNull();
    expect(screen.getByTestId(top)).toBeVisible();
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
  expect(screen.getByTestId(top)).toBeVisible();
});

test.each([44, 47])(
  'retains previously admitted physical rail through actual %d-point contour then paged receipt',
  async height => {
    const h = await mountRailActions();
    const folded = {
      ...ordinary,
      windowBounds: { ...ordinary.windowBounds, width: 430 },
    };
    const full = attached('right', folded);
    const keyboard = keyboardBelow(folded, 166);
    await h.report(full);
    await h.measureViewport(
      folded.windowBounds.width,
      folded.windowBounds.height,
    );
    await h.resizeForKeyboard(keyboard.height);
    const clipped = {
      ...full,
      attachedRailReceipt: 'a13f06e4-a066-45a9-a2ad-72c11a98ecdb',
      dockedKeyboardFrame: keyboard,
      navigationFrame: { ...full.navigationFrame, y: 76, height },
    };
    await h.report(clipped);
    expect(screen.getByTestId(rail)).toHaveProp('layoutMode', 'right');
    expect(screen.queryByTestId(top)).toBeNull();
    const mounted = screen.getByTestId(rail);
    expect(mounted.props.scrollRailPlan.pages.flat()).toContain('page:save');
    const clip = mounted.props.scrollRailPlan.clip;
    await h.report({
      ...clipped,
      attachedRailReceipt: 'a3f760af-ecba-4bf4-9c8b-947ce132d880',
      attachedRailIsPaged: true,
      viewportBounds: { ...folded.windowBounds, height: keyboard.y },
      navigationWidth: clip.width,
      navigationFrame: clip,
    });
    expect(screen.getByTestId(rail)).toHaveProp('layoutMode', 'right');
    expect(screen.queryByTestId(top)).toBeNull();
    expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
  },
);
