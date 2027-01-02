import '../../../test-support/mocks/safeArea';
import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { PageHeading } from '../../layout/PageHeading';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
import {
  mountTopActionShell,
  topActionWindows,
  type TopActionScale,
  type TopActionWindow,
} from '../testSupport/topActionShell';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

const gear = 'navigation-tab-settings';
const press = jest.fn();
afterEach(() => {
  press.mockClear();
  jest.restoreAllMocks();
});

function Page({ count, title }: { count: number; title?: string }) {
  useNavigationRouteActions(
    Array.from({ length: count }, (_, index) => ({
      id: 'action-' + index,
      label: 'Action ' + index,
      accessibilityLabel: 'Action ' + index,
      testID: 'action-' + index,
      systemImageName: 'plus',
      onPress: () => press(index),
    })),
  );
  return (
    <View style={pageHeadingStyles.inset} testID="page">
      {title ? <PageHeading testID="page-title">{title}</PageHeading> : null}
    </View>
  );
}

const lines: Record<TopActionWindow, Record<TopActionScale, number>> = {
  'iPhone 390': { 1: 82, 0.823: 75, 3.571: 122 },
  'iPhone 320': { 1: 82, 0.823: 75, 3.571: 122 },
  'Duo in portrait': { 1: 105, 0.823: 98, 3.571: 145 },
};
const cases = (Object.keys(lines) as TopActionWindow[]).flatMap(on =>
  ([1, 0.823, 3.571] as const).flatMap(scale =>
    [true, false].flatMap(settings =>
      [1, 2, 3].flatMap(count =>
        ['기록', undefined].map(title => ({
          on,
          scale,
          settings,
          count,
          title,
        })),
      ),
    ),
  ),
);

/** Every screen that registers its buttons is drawn by this one rule. */
test.each(cases)(
  '$on, text $scale, Settings $settings: $count buttons on one line (title $title)',
  async ({ on, scale, settings, count, title }) => {
    const { width } = topActionWindows[on];
    const y = lines[on][scale];
    const { safe } = await mountTopActionShell({
      on,
      fontScale: scale,
      settings,
      titleID: title && 'page-title',
      children: <Page count={count} title={title} />,
    });
    // One trailing edge, one gap, one line, with or without Settings.
    const ids = Array.from({ length: count }, (_, i) => 'action-' + i);
    if (settings) ids.push(gear);
    expect(shellTopFrames(width)).toEqual(
      Object.fromEntries(
        ids.map((id, i) => [
          id,
          [width - 20 - 44 - (ids.length - 1 - i) * 52, y, 44, 44],
        ]),
      ),
    );
    expectNoBand(safe.top);
    expect(screen.getByTestId('navigation-top-chrome')).toHaveProp(
      'pointerEvents',
      'box-none',
    );
    expect(screen.getByTestId('navigation-floating-actions')).toHaveProp(
      'pointerEvents',
      'box-none',
    );
  },
);

// Keep the same frame comparison for every window and text scale, with two mounts per case.
test.each(
  (Object.keys(lines) as TopActionWindow[]).flatMap(on =>
    ([1, 0.823, 3.571] as const).map(scale => ({ on, scale })),
  ),
)(
  '$on, text $scale: Settings alone and Settings beside buttons have the same frame',
  async ({ on, scale }) => {
    const frames = [];
    for (const count of [0, 2]) {
      const { view, width } = await mountTopActionShell({
        on,
        fontScale: scale,
        settings: true,
        titleID: 'page-title',
        children: <Page count={count} title="기록" />,
      });
      frames.push(shellTopFrames(width)[gear]);
      await view.unmount();
      jest.restoreAllMocks();
    }
    expect(frames[0]).toBeDefined();
    expect(frames[1]).toEqual(frames[0]);
  },
);

const titleStyle = () =>
  StyleSheet.flatten(screen.getByTestId('page-title').props.style);

test('a title with less than 120 pt beside the buttons starts below them and scrolls', async () => {
  // 390: 350 - 3 buttons and Settings (52 + 148 + 8) = 142 stays beside.
  const wide = await mountTopActionShell({
    on: 'iPhone 390',
    settings: true,
    titleID: 'page-title',
    children: <Page count={3} title="기록" />,
  });
  expect(titleStyle()).toMatchObject({ paddingEnd: 208 });
  await wide.view.unmount();
  jest.restoreAllMocks();
  // 320: 72 is left, so the title is 8 pt below the buttons in the scroll view.
  await mountTopActionShell({
    on: 'iPhone 320',
    settings: true,
    titleID: 'page-title',
    children: <Page count={3} title="기록" />,
  });
  expect(titleStyle().paddingEnd).toBeUndefined();
  expect(titleStyle().paddingTop).toBe(75 - 24);
  expectNoBand(59);
});

test('more buttons than the line holds go to More on the same line, never to a second row', async () => {
  const { width, safe } = await mountTopActionShell({
    on: 'iPhone 320',
    settings: true,
    titleID: 'page-title',
    children: <Page count={7} title="기록" />,
  });
  const frames = Object.values(shellTopFrames(width));
  expect(frames.map(([x]) => x)).toEqual([48, 100, 152, 204, 256]);
  expect(new Set(frames.map(([, y]) => y))).toEqual(new Set([82]));
  expect(screen.getByTestId('navigation-page-action-overflow')).toBeVisible();
  expectNoBand(safe.top);
});

test('rotation, a new text size and the keyboard keep one line and one owner', async () => {
  const { change, measure, safe } = await mountTopActionShell({
    on: 'iPhone 390',
    settings: true,
    titleID: 'page-title',
    children: <Page count={2} title="기록" />,
  });
  const row = screen.getByTestId('navigation-floating-actions');
  const expectLine = (width: number, y: number) => {
    expect(shellTopFrames(width)).toEqual({
      'action-0': [width - 168, y, 44, 44],
      'action-1': [width - 116, y, 44, 44],
      [gear]: [width - 64, y, 44, 44],
    });
    expect(screen.getByTestId('navigation-floating-actions')).toBe(row);
    expectNoBand(safe.top);
  };
  expectLine(390, 82);
  await change({ width: 844, height: 390 });
  expectLine(844, 82);
  await change({ width: 844, height: 390, fontScale: 3.571 });
  expectLine(844, 122);
  await change({ width: 390, height: 844 });
  expectLine(390, 82);
  await measure(undefined, {
    dockedKeyboardFrame: { x: 0, y: 508, width: 390, height: 336 },
  });
  expectLine(390, 82);
  await fireEvent.press(screen.getByTestId('action-1'));
  expect(press.mock.calls).toEqual([[1]]);
});

test('the camera moves the buttons sideways on their line, not down', async () => {
  const { measure, safe } = await mountTopActionShell({
    on: 'Duo in portrait',
    settings: true,
    titleID: 'page-title',
    children: <Page count={2} title="기록" />,
  });
  await measure(undefined, {
    camera: { x: 560, y: 90, width: 40, height: 40 },
  });
  const frames = shellTopFrames(669);
  expect(frames[gear]).toEqual([605, 105, 44, 44]);
  expect(frames['action-1']).toEqual([508, 105, 44, 44]);
  expect(frames['action-0']).toEqual([456, 105, 44, 44]);
  expectNoBand(safe.top);
});
