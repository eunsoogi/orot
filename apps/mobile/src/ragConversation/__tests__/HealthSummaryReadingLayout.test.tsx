import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { HealthSummaryCard } from '../HealthSummaryCard';
import { reportA2UISurfaceTestID } from '../ReportA2UISection';
import { appColors } from '../../layout/appColors';
import {
  flat,
  hosts,
  longParagraph,
  longTitle,
  readingOrder,
  renderCard,
  second,
  summary,
  third,
} from '../testSupport/healthSummaryReadingFixtures';

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

test('a saved summary reads title, prose, notes, whole evidence counts, then sources from one left edge', async () => {
  const onOpenSource = jest.fn();
  await renderCard(summary(), onOpenSource);
  const card = screen.getByTestId('health-summary-card');
  const sections = within(card).getAllByTestId('report-a2ui-reading-section');
  expect(sections).toHaveLength(2);
  // Only the first section holds the key Card node; it keeps its role in the
  // tree but no tinted inset, so its text starts where later sections start.
  const keyCard = within(sections[0]!).getByTestId('conversation-a2ui-card');
  expect(flat(keyCard).backgroundColor).toBeUndefined();
  expect(flat(keyCard).padding).toBeUndefined();
  expect(
    within(sections[1]!).queryByTestId('conversation-a2ui-card'),
  ).toBeNull();
  // Later sections are told apart by a hairline, not by a surface.
  expect(flat(sections[0]!).borderTopWidth).toBeUndefined();
  expect(flat(sections[1]!)).toMatchObject({
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: appColors.border,
  });
  for (const section of sections) {
    expect(flat(section).backgroundColor).toBeUndefined();
    expect(flat(section).paddingLeft ?? flat(section).padding).toBeUndefined();
  }

  // Both headings are announced as headers by their full stored text.
  expect(screen.getByRole('header', { name: longTitle })).toBeVisible();
  expect(screen.getByRole('header', { name: '합성 활동량' })).toBeVisible();
  expect(flat(screen.getByText(longTitle))).toMatchObject({
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '600',
  });
  expect(flat(screen.getByText(longParagraph))).toMatchObject({
    fontSize: 16,
    lineHeight: 24,
  });

  const order = readingOrder(sections[0]!);
  const at = (text: string) => order.findIndex(value => value.includes(text));
  expect(at(longTitle)).toBe(0);
  expect(at(longTitle)).toBeLessThan(at(longParagraph));
  expect(at(longParagraph)).toBeLessThan(at('합성 불확실성'));
  expect(at('합성 불확실성')).toBeLessThan(at('합성 빠진 기록'));
  expect(at('합성 빠진 기록')).toBeLessThan(at('뒷받침 근거 2개'));
  expect(at('뒷받침 근거 2개')).toBeLessThan(at('반대 근거 1개'));
  expect(at('반대 근거 1개')).toBeLessThan(at('건강 기록 · 2026-10-01'));

  // Each count is its own text in a wrapping row, never split mid-count.
  const row = within(sections[0]!).getByTestId('report-evidence-labels');
  expect(flat(row)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  expect(within(row).getByText('뒷받침 근거 2개')).toBeVisible();
  expect(within(row).getByText('반대 근거 1개')).toBeVisible();
  expect(within(row).queryByText(/·/)).toBeNull();

  // Sources wrap at the left edge instead of scrolling sideways.
  const strip = within(sections[0]!).getByTestId('rag-conversation-sources');
  expect(strip.type).not.toBe('RCTScrollView');
  expect(strip.props.horizontal).toBeUndefined();
  expect(flat(strip)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  const pill = within(sections[0]!).getByTestId(
    'overview-artifact-health-summary-section-0-citation-0',
  );
  expect(flat(pill)).toMatchObject({ minHeight: 44, maxWidth: '100%' });
  expect(
    within(pill).getByText('건강 기록 · 2026-10-01').props.numberOfLines,
  ).toBeUndefined();
  // The pill keeps its role, full name and press target.
  expect(pill.props.accessibilityRole).toBe('button');
  expect(pill.props.accessibilityLabel).toMatch(/원문 근거 열기/);
  await fireEvent.press(
    within(sections[0]!).getByTestId(
      'overview-artifact-health-summary-section-0-citation-1',
    ),
  );
  expect(onOpenSource).toHaveBeenCalledWith(second);
  // The third source is behind the same "+1" control as before, now wrapping.
  const more = within(sections[0]!).getByRole('button', {
    name: '근거 1개 더 보기',
  });
  expect(flat(more)).toMatchObject({ minHeight: 44, maxWidth: '100%' });
  await fireEvent.press(more);
  await fireEvent.press(
    within(sections[0]!).getByTestId(
      'overview-artifact-health-summary-section-0-citation-2',
    ),
  );
  expect(onOpenSource).toHaveBeenLastCalledWith(third);
});

test('the reading layout sets no font cap, fixed size or horizontal scroll at the largest text size', async () => {
  Dimensions.set({
    window: { ...original, width: 320, fontScale: 3.12 },
  });
  await renderCard(summary());
  const card = screen.getByTestId('health-summary-card');
  for (const node of hosts(card)) {
    const style = flat(node);
    if (node.type === 'Text') {
      expect(node.props.maxFontSizeMultiplier).toBeUndefined();
      expect(node.props.numberOfLines).toBeUndefined();
      expect(node.props.adjustsFontSizeToFit).not.toBe(true);
    }
    // Only the 18 pt source symbol has a fixed box; no text box is fixed.
    for (const size of [style.height, style.width, style.maxHeight])
      if (typeof size === 'number') expect(size).toBeLessThanOrEqual(24);
    expect(node.props.horizontal).not.toBe(true);
  }
  // Evidence labels wrap within the icon's adjacent flexible group.
  for (const group of within(card).getAllByTestId('report-evidence-labels'))
    expect(flat(group)).toMatchObject({ flexWrap: 'wrap', flexShrink: 1 });
});

test('an unsaved or failed summary keeps its plain text without the reading layout', async () => {
  for (const status of ['failed', 'source_unavailable'] as const) {
    const view = await render(
      <HealthSummaryCard
        result={summary({ savedSummary: { status } })}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(screen.queryAllByTestId(reportA2UISurfaceTestID)).toHaveLength(0);
    expect(screen.queryAllByTestId('report-a2ui-reading-section')).toHaveLength(
      0,
    );
    expect(screen.getByText(longParagraph)).toBeVisible();
    expect(
      screen.getByRole('button', { name: '저장 다시 시도' }),
    ).toBeVisible();
    await view.unmount();
  }
});
