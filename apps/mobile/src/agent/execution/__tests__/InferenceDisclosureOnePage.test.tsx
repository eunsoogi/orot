import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  layoutScreen,
  type LaidOutNode,
} from '../../../layout/testSupport/measuredLayout';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import {
  tallestConsent,
  voiceToolsConsent,
} from '../testSupport/tallestConsent';

let mockWindow = { width: 393, height: 852, fontScale: 1, scale: 3 };
let mockInsets = { top: 59, right: 0, bottom: 34, left: 0 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}));
jest.mock('react-native-safe-area-context', () => ({
  ...require('../../../../test-support/safeAreaMock').safeAreaMock(),
  useSafeAreaInsets: () => mockInsets,
  useSafeAreaFrame: () => ({ x: 0, y: 0, ...mockWindow }),
}));

/** Window, top and bottom safe area, and the lane the Duo rail keeps at the right. */
const fitting = {
  'regular iPhone': [393, 852, 59, 34, 0],
  'wide Duo window': [880, 760, 24, 21, 84],
  // 1398 x 2034 px at scale 3, the outer display of the folded Duo.
  'folded Duo window': [466, 678, 0, 34, 84],
} as const;

function useWindow(
  [width, height, top, bottom, rail]: readonly [
    number,
    number,
    number,
    number,
    number,
  ],
  fontScale = 1,
) {
  mockWindow = { width: width - rail, height, fontScale, scale: 3 };
  mockInsets = { top, right: 0, bottom, left: 0 };
}

/** The layout helper has no lateral safe area, so the lane is left out of the width. */
const laidOut = () =>
  layoutScreen({
    ...mockWindow,
    safeTop: mockInsets.top,
    safeBottom: mockInsets.bottom,
  });
const find = (nodes: readonly LaidOutNode[], testID: string) =>
  nodes.find(node => node.testID === testID)!;

/** Reports the laid-out sizes, as native layout does after each commit. */
async function settle() {
  for (let pass = 0; pass < 2; pass += 1) {
    const nodes = laidOut();
    for (const part of ['sheet', 'body', 'footer']) {
      const { x, y, width, height } = find(
        nodes,
        `inference-disclosure-${part}`,
      );
      await fireEvent(
        screen.getByTestId(`inference-disclosure-${part}`),
        'layout',
        { nativeEvent: { layout: { x, y, width, height } } },
      );
    }
  }
  return laidOut();
}

/** Each consent with the number of its rows and folded lines. */
const consents = {
  'six groups': [async () => tallestConsent(false), 7],
  'six groups and the vendor line': [async () => tallestConsent(true), 8],
  'voice tools': [async () => voiceToolsConsent(), 3],
} as const;

const cases = Object.keys(fitting).flatMap(window =>
  Object.keys(consents).map(
    consent =>
      [
        window as keyof typeof fitting,
        consent as keyof typeof consents,
      ] as const,
  ),
);

test.each(cases)(
  '%s shows the consent for %s on one page',
  async (name, kind) => {
    useWindow(fitting[name]);
    const [build, folds] = consents[kind];
    const summary = await build();
    await render(
      <InferenceDisclosureSheet summary={summary} onDecision={jest.fn()} />,
    );
    const nodes = await settle();
    expect(screen.queryByTestId('inference-disclosure-content')).toBeNull();
    expect(nodes.some(node => node.scrolls)).toBe(false);
    const bottom = mockWindow.height - mockInsets.bottom;
    const allow = find(nodes, 'inference-disclosure-allow');
    const cancel = find(nodes, 'inference-disclosure-cancel');
    const footer = find(nodes, 'inference-disclosure-footer');
    const body = find(nodes, 'inference-disclosure-body');
    expect(body.y).toBeGreaterThanOrEqual(mockInsets.top);
    expect(body.y + body.height).toBeLessThanOrEqual(footer.y);
    expect(footer.y + footer.height).toBeLessThanOrEqual(bottom);
    // 취소 leads and the consent trails, on one line and tall enough to press.
    expect(cancel.y).toBe(allow.y);
    expect(cancel.x + cancel.width).toBeLessThan(allow.x);
    for (const button of [cancel, allow])
      expect(button.height).toBeGreaterThanOrEqual(44);
    // Every row and line is inside the page, whole, and at least a touch target high.
    const rows = nodes.filter(node =>
      /^inference-disclosure-(group-|vendor-line|notice-line)/.test(
        node.testID ?? '',
      ),
    );
    expect(rows).toHaveLength(folds);
    for (const row of rows) {
      expect(row.height).toBeGreaterThanOrEqual(44);
      expect(row.y + row.height).toBeLessThanOrEqual(footer.y);
    }
  },
);

test.each([
  ['compact pane', [440, 760, 47, 34, 84]],
  ['narrow pane', [390, 760, 47, 34, 72]],
] as const)(
  '%s keeps both buttons reachable, scrolling only if needed',
  async (_, window) => {
    useWindow(window);
    await render(
      <InferenceDisclosureSheet
        summary={tallestConsent(true)}
        onDecision={jest.fn()}
      />,
    );
    const nodes = await settle();
    const footer = find(nodes, 'inference-disclosure-footer');
    const bottom = mockWindow.height - mockInsets.bottom;
    if (footer.y + footer.height > bottom)
      expect(screen.getByTestId('inference-disclosure-content')).toBeTruthy();
    else
      expect(screen.queryByTestId('inference-disclosure-content')).toBeNull();
  },
);

test('larger text scrolls as one page and stacks the buttons', async () => {
  useWindow(fitting['folded Duo window'], 3.1);
  await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={jest.fn()}
    />,
  );
  const nodes = await settle();
  expect(nodes.filter(node => node.scrolls)).toHaveLength(1);
  const allow = find(nodes, 'inference-disclosure-allow');
  const cancel = find(nodes, 'inference-disclosure-cancel');
  expect(allow.y + allow.height).toBeLessThanOrEqual(cancel.y);
  // Everything, including the buttons, is inside the one scroll view.
  expect(cancel.parents.some(node => node.scrolls)).toBe(true);
  for (const { props } of screen.getAllByText(/./)) {
    expect(props.numberOfLines).toBeUndefined();
    expect(props.allowFontScaling).not.toBe(false);
    expect(props.maxFontSizeMultiplier).toBeUndefined();
  }
});
