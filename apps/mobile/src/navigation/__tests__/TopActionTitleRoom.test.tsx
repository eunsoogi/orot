import '../../../test-support/mocks/safeArea';
import { screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { PageHeading } from '../../layout/PageHeading';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import { overlaps } from '../../layout/testSupport/measuredLayout';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
import { RecordsDocumentReview } from '../../routes/RecordsDocumentReview';
import {
  mountTopActionShell,
  topActionWindows,
  type TopActionScale,
  type TopActionWindow,
} from '../testSupport/topActionShell';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

const gear = 'navigation-tab-settings';
const none = jest.fn();
afterEach(() => {
  jest.restoreAllMocks();
});

function Page({ count, title }: { count: number; title: string }) {
  useNavigationRouteActions(
    Array.from({ length: count }, (_, index) => ({
      id: 'action-' + index,
      label: 'Action ' + index,
      accessibilityLabel: 'Action ' + index,
      testID: 'action-' + index,
      systemImageName: 'plus',
      onPress: none,
    })),
  );
  return (
    <View style={pageHeadingStyles.inset}>
      <PageHeading testID="page-title">{title}</PageHeading>
    </View>
  );
}

// Side insets of 40, then 44 pt and 8 pt for each of the buttons, leave the rest.
test.each(
  ([1, 0.823, 3.571] as const).flatMap(scale =>
    [
      [true, 3, 368, 120],
      [true, 3, 367, 119],
      [false, 4, 368, 120],
      [false, 4, 367, 119],
      // The recording review with its four buttons on the narrowest phone.
      [false, 4, 320, 72],
    ].map(row => [scale, ...row] as [TopActionScale, boolean, number, number]),
  ),
)(
  'text %s, Settings %s, %s buttons at width %s: the title is never under a button',
  async (scale, settings, count, width) => {
    const { change, layout, safe } = await mountTopActionShell({
      on: 'iPhone 390',
      fontScale: scale,
      settings,
      titleID: 'page-title',
      children: <Page count={count} title="진료 녹음 검토" />,
    });
    await change({ width, height: 844 });
    const nodes = layout();
    const buttons = nodes.filter(({ parents }) =>
      /^navigation-floating-(actions|settings)$/.test(
        parents.at(-1)?.testID ?? '',
      ),
    );
    expect(buttons).toHaveLength(4);
    const title = nodes.find(({ testID }) => testID === 'page-title')!;
    const drawn = title.drawn!;
    expect(title.parents.some(({ scrolls }) => scrolls)).toBe(true);
    for (const button of buttons) expect(overlaps(drawn, button)).toBe(false);
    const first = Math.min(...buttons.map(({ x }) => x));
    const { y, height } = buttons[0]!;
    expect(drawn.x).toBe(20);
    if (width >= 368) {
      // It wraps in the 120 pt that are left and ends 8 pt before the buttons,
      // and its first line has the centre of the buttons.
      expect(first - 8 - drawn.x).toBe(120);
      expect(drawn.x + drawn.width).toBeLessThanOrEqual(first - 8 + 0.5);
      expect(drawn.y + drawn.lineHeight / 2).toBeCloseTo(y + height / 2, 0);
    } else {
      // It starts 8 pt below the buttons, over the whole width, in the scroll view.
      expect(drawn.width).toBeGreaterThan(120);
      expect(drawn.y).toBeCloseTo(y + height + 8, 0);
    }
    expectNoBand(safe.top);
  },
);

test.each(
  (Object.keys(topActionWindows) as TopActionWindow[]).flatMap(on =>
    ([1, 0.823, 3.571] as const).map(scale => [on, scale] as const),
  ),
)(
  'the review of an imported document on %s, text %s, has Settings where Records has it without a review',
  async (on, fontScale) => {
    const records = await mountTopActionShell({
      on,
      fontScale,
      settings: true,
      titleID: 'page-title',
      children: <Page count={0} title="기록" />,
    });
    const { [gear]: root } = shellTopFrames(records.width);
    expect(root).toBeDefined();
    await records.view.unmount();
    jest.restoreAllMocks();
    const { width, safe } = await mountTopActionShell({
      on,
      fontScale,
      settings: true,
      titleID: 'medical-document-review-title',
      children: (
        <RecordsDocumentReview
          document={{
            id: 'synthetic-staged',
            displayName: 'Synthetic staged document.pdf',
            contentHash: 'sha256:synthetic',
            sections: [],
          }}
          busy={false}
          message={null}
          onSave={none}
          onCancel={none}
        />
      ),
    });
    const [x, y] = root!;
    expect(shellTopFrames(width)).toEqual({
      'medical-document-save': [x! - 104, y, 44, 44],
      'medical-document-cancel': [x! - 52, y, 44, 44],
      [gear]: root,
    });
    expectNoBand(safe.top);
  },
);

test('Settings of Overview, which shows no title, keeps its higher place', async () => {
  for (const on of Object.keys(topActionWindows) as TopActionWindow[]) {
    const { view, width, safe } = await mountTopActionShell({
      on,
      settings: true,
      children: <View testID="overview" />,
    });
    expect(shellTopFrames(width)).toEqual({
      [gear]: [width - 64, safe.top + 8, 44, 44],
    });
    await view.unmount();
    jest.restoreAllMocks();
  }
});
