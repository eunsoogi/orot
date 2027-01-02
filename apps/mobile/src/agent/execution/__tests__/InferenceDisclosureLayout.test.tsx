import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import {
  layoutScreen,
  type LaidOutNode,
} from '../../../layout/testSupport/measuredLayout';
import { modalGeometry } from '../../../layout/testSupport/modalWindowGeometry';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { openDisclosureFullText } from '../testSupport/consentSheet';
import { tallestConsent } from '../testSupport/tallestConsent';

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
// This page starts from a person who has not selected the overseas transfer yet.
jest.mock('../overseasTransferSelection', () => ({
  overseasTransferSelected: async () => false,
  selectOverseasTransfer: async () => {},
}));

const id = (part: string) => `inference-disclosure-${part}`;

async function show(
  [width, height, top, bottom]: readonly number[],
  fontScale = 1,
) {
  mockWindow = { width: width!, height: height!, fontScale, scale: 3 };
  mockInsets = { top: top!, right: 0, bottom: bottom!, left: 0 };
  const onDecision = jest.fn();
  await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={onDecision}
    />,
  );
  await screen.findByTestId(id('overseas-transfer-checkbox'));
  return onDecision;
}
const laidOut = () =>
  layoutScreen({
    ...mockWindow,
    safeTop: mockInsets.top,
    safeBottom: mockInsets.bottom,
  });
const find = (nodes: readonly LaidOutNode[], part: string) =>
  nodes.find(node => node.testID === id(part))!;
/** Window and safe area, without the lane that the Duo rail keeps at the right. */
const windows = {
  'regular iPhone': [393, 852, 59, 34],
  'unfolded Duo': [796, 760, 24, 21],
  'folded Duo': [382, 678, 0, 34],
} as const;
const order = [
  'title',
  'recipient',
  'vendor-line',
  'all-checkbox',
  'items',
  'caption',
  'allow',
  'cancel',
];

test.each(Object.keys(windows) as (keyof typeof windows)[])(
  '%s shows the whole consent in the order of the design without scrolling',
  async name => {
    await show(windows[name]);
    const nodes = laidOut();
    const warnings = nodes.filter(node => node.testID === id('vendor-line'));
    expect(warnings).toHaveLength(2);
    // Both warnings must fit in sequence, not just the first matching element.
    const parts = order.flatMap(part =>
      part === 'vendor-line' ? warnings : [find(nodes, part)],
    );
    parts
      .slice(1)
      .forEach((part, index) =>
        expect(part.y).toBeGreaterThanOrEqual(
          parts[index]!.y + parts[index]!.height,
        ),
      );
    const cancel = parts.at(-1)!;
    expect(cancel.y + cancel.height).toBeLessThanOrEqual(
      mockWindow.height - mockInsets.bottom,
    );
    // The buttons follow the caption instead of standing at the end of the window.
    const [caption, allow] = ['caption', 'allow'].map(part =>
      find(nodes, part),
    );
    expect(allow!.y - caption!.y - caption!.height).toBeLessThan(32);
    // An item and its full-text button share one line at the ordinary size.
    for (const item of ['transfer', 'overseas-transfer']) {
      const box = find(nodes, `${item}-checkbox`);
      const detail = find(nodes, `${item}-detail`);
      expect(detail.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect(detail.y).toBeGreaterThanOrEqual(box.y);
      expect(detail.y + detail.height).toBeLessThanOrEqual(box.y + box.height);
    }
    const title = nodes.find(({ text }) => text === '개인정보 국외 이전 동의')!;
    expect(title.drawn!.height / title.drawn!.lineHeight).toBe(1);
  },
);

test.each([1, 3.1])(
  'at text size %s every control is a whole touch target inside the one scroll view',
  async fontScale => {
    await show(windows['folded Duo'], fontScale);
    const nodes = laidOut();
    expect(nodes.filter(node => node.scrolls)).toHaveLength(1);
    for (const part of [
      'all-checkbox',
      'transfer-checkbox',
      'transfer-detail',
      'overseas-transfer-checkbox',
      'overseas-transfer-detail',
      'allow',
      'cancel',
    ]) {
      const node = find(nodes, part);
      expect(node.height).toBeGreaterThanOrEqual(44);
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(mockWindow.width);
      expect(node.parents.some(parent => parent.scrolls)).toBe(true);
    }
    const box = find(nodes, 'transfer-checkbox');
    const detail = find(nodes, 'transfer-detail');
    // Large text moves the full-text button under its item.
    expect(detail.y >= box.y + box.height).toBe(fontScale > 1);
    for (const { props } of screen.getAllByText(/./)) {
      expect(props.numberOfLines).toBeUndefined();
      expect(props.allowFontScaling).not.toBe(false);
      expect(props.maxFontSizeMultiplier).toBeUndefined();
    }
  },
);

test('the first screen says only what the design shows, with the names from the inputs', async () => {
  await show(windows['regular iPhone']);
  expect(screen.getByTestId(id('title'))).toHaveTextContent('외부 전송 동의');
  // Every recipient once, joined with commas, without a model.
  expect(screen.getByTestId(id('recipient'))).toHaveTextContent(
    'Google Cloud API, OpenAI API, Europe PMC',
    { exact: true },
  );
  const warning = '무료 등급 키로 보낸 내용은 Google이 읽고 쓸 수 있어요.';
  const region =
    '유럽경제지역, 스위스, 영국에서는 결제 계정이 연결된 유료 API만 쓸 수 있어요.';
  expect(
    screen
      .getAllByTestId(id('vendor-line'))
      .map(({ props }) => props.accessibilityLabel),
  ).toEqual([`주의, ${region}`, `주의, ${warning}`]);
  expect(screen.getByTestId(id('caption'))).toHaveTextContent(
    '동의 내용은 설정 > 개인정보 처리방침에서 언제든 철회할 수 있어요.',
  );
  for (const removed of [
    /사용할 AI/,
    /통합 동의/,
    /\(필수\)/,
    /선택해야 승인할 수 있어요/,
  ])
    expect(screen.queryByText(removed)).toBeNull();
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
  // VoiceOver reads the badge, the item and its state; each full text names its item.
  expect(
    screen
      .getAllByRole('checkbox')
      .map(({ props }) => [
        props.accessibilityLabel,
        props.accessibilityState.checked,
      ]),
  ).toEqual([
    ['전체 동의', false],
    ['필수, 외부 AI 전송 동의', false],
    ['필수, 개인정보 국외 이전 동의', false],
  ]);
  expect(
    screen.getAllByRole('button').map(({ props }) => props.accessibilityLabel),
  ).toEqual([
    '외부 AI 전송 동의 전체 보기',
    '개인정보 국외 이전 동의 전체 보기',
    '동의',
    '취소',
  ]);
});

test('leaving, locking and returning change nothing on the page or in the open full text', async () => {
  const listeners: ((state: AppStateStatus) => void)[] = [];
  const spy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() } as never;
    });
  await show(windows['regular iPhone']);
  await fireEvent.press(screen.getByTestId(id('transfer-checkbox')));
  await openDisclosureFullText();
  const before = JSON.stringify(screen.toJSON());
  for (const state of ['inactive', 'background', 'active'] as const) {
    await act(async () => listeners.forEach(listener => listener(state)));
    expect(JSON.stringify(screen.toJSON())).toBe(before);
  }
  spy.mockRestore();
});

test('cancel, the VoiceOver escape and the system dismissal each deny once', async () => {
  const decide = await show(windows['regular iPhone']);
  await fireEvent.press(screen.getByTestId(id('cancel')));
  await fireEvent(screen.getByTestId(id('sheet')), 'accessibilityEscape');
  const modal = screen.getByTestId(id('modal'));
  expect(modal.props.presentationStyle).toBe('fullScreen');
  expect(modal.props.allowSwipeDismissal).toBeUndefined();
  await fireEvent(modal, 'requestClose');
  expect(decide.mock.calls).toEqual([[false], [false], [false]]);
});

test('the close button of the measured rail denies', async () => {
  const decide = await show(windows['regular iPhone']);
  expect(screen.queryByTestId(id('close'))).toBeNull();
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent: modalGeometry('right') },
  );
  await fireEvent.press(screen.getByLabelText('현재 화면 닫기'));
  expect(decide.mock.calls).toEqual([[false]]);
});
