import '../../../test-support/mocks/safeArea';
import { screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { PageHeading } from '../../layout/PageHeading';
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

function Page({ count }: { count: number }) {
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
    <View>
      <PageHeading testID="page-title">진료 녹음 검토</PageHeading>
    </View>
  );
}

const title = () => {
  const { paddingEnd = 0, paddingTop = 0 } = StyleSheet.flatten(
    screen.getByTestId('page-title').props.style,
  );
  return { end: Number(paddingEnd), top: Number(paddingTop) };
};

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
    const { change, safe } = await mountTopActionShell({
      on: 'iPhone 390',
      fontScale: scale,
      settings,
      titleID: 'page-title',
      children: <Page count={count} />,
    });
    await change({ width, height: 844 });
    const frames = Object.values(shellTopFrames(width));
    expect(frames).toHaveLength(4);
    const first = Math.min(...frames.map(([x]) => x!));
    const bottom = frames[0]![1]! + 44;
    const { end, top } = title();
    if (width >= 368) {
      // It wraps in the 120 pt that are left and ends 8 pt before the buttons.
      expect(width - 20 - end).toBe(first - 8);
      expect(width - 40 - end).toBe(120);
      // The drawn title is rounded to a pixel, the padding is not.
      expect(top).toBeCloseTo(0, 1);
    } else {
      // It starts 8 pt below the buttons, over the whole width, in the scroll view.
      expect(end).toBe(0);
      expect(safe.top + 24 + top).toBe(bottom + 8);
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
      children: <Page count={0} />,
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
