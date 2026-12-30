import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import {
  layoutScreen,
  overlaps,
} from '../../layout/testSupport/measuredLayout';
import { pageHeadingStyles } from '../../layout/pageHeadingPresentation';
import { modalGeometry } from '../../layout/testSupport/modalWindowGeometry';
import InferenceDisclosureSheet from '../../agent/execution/InferenceDisclosureSheet';
import { NAVIGATION_CONTENT_GAP } from '../../navigation/navigationLayout';
import { settingsTextSurface } from '../../routes/settingsListColors';
import { tallestConsent } from '../../agent/execution/testSupport/tallestConsent';

const mockSelect = jest.fn(async () => {});
jest.mock('../../agent/execution/overseasTransferSelection', () => ({
  overseasTransferSelected: async () => false,
  selectOverseasTransfer: () => mockSelect(),
}));

const hidden = { includeHiddenElements: true };
const item = (name: string) => `inference-disclosure-${name}`;
const documents = [
  ['transfer', 'inference-disclosure', '외부 AI 전송 동의'],
  ['overseas-transfer', 'overseas', '오롯 개인정보 국외 이전 안내'],
] as const;
/** Every control that closes the document, wherever it stands. */
const closes = (id: string) =>
  within(
    screen.getByTestId(`privacy-notice-modal-window-${id}`),
  ).queryAllByLabelText('현재 화면 닫기', hidden);
const ticks = () =>
  ['all', 'transfer', 'overseas-transfer'].map(
    name =>
      screen.getByTestId(item(`${name}-checkbox`), hidden).props
        .accessibilityState.checked,
  );
/** Opens the sheet of a save with one item ticked, then a full text over it. */
async function openText(
  row: string,
  id: string,
  side?: 'left' | 'right' | 'compact',
) {
  const onDecision = jest.fn();
  await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={onDecision}
    />,
  );
  await screen.findByTestId(item('overseas-transfer-checkbox'));
  await fireEvent.press(screen.getByTestId(item('transfer-checkbox')));
  await fireEvent.press(screen.getByTestId(item(`${row}-detail`)));
  if (side)
    await fireEvent(
      screen
        .getAllByTestId('navigation-window-geometry-sensor', hidden)
        .at(-1)!,
      'geometryChange',
      { nativeEvent: modalGeometry(side) },
    );
  expect(screen.getByTestId(`privacy-notice-modal-${id}`)).toBeTruthy();
  return onDecision;
}

afterEach(() => jest.restoreAllMocks());

describe.each(documents)('the full text of the %s row', (row, id, title) => {
  test.each([undefined, 'compact', 'left', 'right'] as const)(
    'has one close beside or over the document, never in it, in a window with side %s',
    async side => {
      const onDecision = await openText(row, id, side);
      expect(closes(id)).toHaveLength(1);
      expect(
        within(
          screen.getByTestId(`privacy-notice-modal-scroll-${id}`),
        ).queryByText('닫기'),
      ).toBeNull();
      const close = `privacy-notice-modal-close-${id}`;
      if (side !== 'left' && side !== 'right') {
        const nodes = layoutScreen({
          width: 393,
          height: 852,
          fontScale: 1,
          safeTop: 59,
          safeBottom: 34,
        });
        const button = nodes.find(({ testID }) => testID === close)!;
        expect(button.parents.some(({ scrolls }) => scrolls)).toBe(false);
        expect([button.width, button.height]).toEqual([44, 44]);
        // Only the title shares its line, and leaves it room.
        for (const node of nodes)
          if (node.text && node.parents.some(({ scrolls }) => scrolls)) {
            const text = node.drawn ?? node;
            expect(overlaps(text, button)).toBe(false);
            if (node.testID !== `privacy-notice-modal-title-${id}`)
              expect(text.y).toBeGreaterThanOrEqual(button.y + 44);
          }
      }

      jest
        .spyOn(require('react-native'), 'findNodeHandle')
        .mockImplementation(
          host => (host as { props: { testID?: string } }).props.testID,
        );
      const focus = jest
        .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
        .mockImplementation(() => {});
      focus.mockClear();
      const { onDismiss } = screen.getByTestId(`privacy-notice-modal-${id}`)
        .props as { readonly onDismiss: () => void };
      await fireEvent.press(closes(id)[0]!);
      expect(screen.queryByTestId(`privacy-notice-modal-${id}`)).toBeNull();
      expect(focus).not.toHaveBeenCalled();
      onDismiss();
      expect(focus.mock.calls).toEqual([[item(`${row}-detail`)]]);
      expect(ticks()).toEqual(['mixed', true, false]);
      expect(onDecision).not.toHaveBeenCalled();
      expect(mockSelect).not.toHaveBeenCalled();
    },
  );

  test.each(['compact', 'left', 'right'] as const)(
    'reads like any other screen in a window with side %s',
    async side => {
      await openText(row, id, side);
      const modal = within(
        screen.getByTestId(`privacy-notice-modal-window-${id}`),
      );
      // One title, in the size and place of every screen, and not again in the text.
      const heading = modal.getByTestId(`privacy-notice-modal-title-${id}`);
      expect(modal.getAllByText(title)).toEqual([heading]);
      expect(heading).toHaveProp('accessibilityRole', 'header');
      expect(StyleSheet.flatten(heading.props.style)).toMatchObject(
        pageHeadingStyles.title as object,
      );
      const width = side === 'compact' ? 360 : 880;
      const nodes = layoutScreen({ width, height: 760, fontScale: 1 });
      const scroll = nodes.find(
        ({ testID }) => testID === `privacy-notice-modal-scroll-${id}`,
      )!;
      // The indicator is at the edge of the screen, outside the side area.
      expect([scroll.x, scroll.x + scroll.width]).toEqual([0, width]);
      const inside = nodes.filter(({ parents }) => parents.includes(scroll));
      const texts = inside.filter(({ text }) => text);
      const first = texts[0]!;
      expect(first.testID).toBe(`privacy-notice-modal-title-${id}`);
      expect(first.y).toBeCloseTo(pageHeadingStyles.inset.paddingTop, 0);
      for (const text of texts) {
        if (side === 'right')
          expect(text.x + text.width).toBeLessThanOrEqual(816);
        if (side === 'left') expect(text.x).toBeGreaterThanOrEqual(64);
      }
      // Below the last card is only the gap that every page keeps.
      const content = inside.find(
        ({ testID }) => testID === 'safe-area-scroll-readable-content',
      )!;
      const last = Math.max(...texts.map(text => text.y + text.height));
      expect(content.y + content.height - last).toBeLessThanOrEqual(
        NAVIGATION_CONTENT_GAP + settingsTextSurface.paddingVertical + 1,
      );
    },
  );

  test('the VoiceOver escape closes only the document', async () => {
    const onDecision = await openText(row, id);
    await fireEvent(
      screen.getByTestId(`privacy-notice-modal-window-${id}`),
      'accessibilityEscape',
    );
    expect(screen.queryByTestId(`privacy-notice-modal-${id}`)).toBeNull();
    expect(screen.getByTestId(item('sheet'))).toBeTruthy();
    expect(ticks()).toEqual(['mixed', true, false]);
    expect(onDecision).not.toHaveBeenCalled();
  });
});
