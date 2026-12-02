import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PanResponder, Platform, StyleSheet } from 'react-native';
import { t } from '../../i18n';
import type { ManualHistoryScreenRecord } from '../../manualHistory/types';
import { SavedMemorySwipeRow } from '../SavedMemorySwipeRow';
import { unifySavedMemories } from '../unifiedSavedMemories';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

const record: ManualHistoryScreenRecord = {
  id: 'synthetic',
  kind: 'note',
  title: 'Synthetic original',
  details: 'Synthetic detail',
  effectiveDate: { status: 'unknown' },
  recordedAt: '2026-01-04T00:00:00Z',
  provenance: { origin: 'user_reported' },
  reviewState: { status: 'unreviewed' },
};
const manual = unifySavedMemories([], [record])[0]!;

test.each([
  { state: 'read-only', enabled: false, disabled: false },
  { state: 'busy', enabled: true, disabled: true },
])(
  'a $state Memory row can open but does not advertise Delete',
  async flags => {
    const open = jest.fn();
    const remove = jest.fn();
    await render(
      <SavedMemorySwipeRow
        row={manual}
        enabled={flags.enabled}
        disabled={flags.disabled}
        revealed={false}
        onReveal={jest.fn()}
        divider={false}
        onDelete={remove}
        onAccessibleDelete={remove}
        onOpen={open}
      />,
    );
    const row = screen.getByTestId(`saved-memory-entry-${manual.id}`);
    expect(row.props.accessibilityActions).toBeUndefined();
    await fireEvent(row, 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    });
    await fireEvent.press(row);
    expect(open).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  },
);

test('manual Memory keeps its full accessible name, detail hint and row geometry', async () => {
  const long = {
    ...manual,
    text: 'Synthetic memory text '.repeat(20),
  };
  const open = jest.fn();
  await render(
    <SavedMemorySwipeRow
      row={long}
      enabled
      disabled={false}
      revealed={false}
      onReveal={jest.fn()}
      divider={false}
      onDelete={jest.fn()}
      onOpen={open}
    />,
  );
  const title = long.text.trim();
  const button = screen.getByTestId(`saved-memory-entry-${long.id}`);
  expect(button.props.accessibilityLabel).toContain(title);
  expect(button.props.accessibilityHint).toBe(t('savedMemory.openDetail'));
  expect(button).toHaveStyle({ minHeight: 44, paddingVertical: 14 });
  expect(screen.getByText(title)).toHaveStyle({
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 22,
  });
  expect(screen.getByText(title).props.numberOfLines).toBe(2);
  await fireEvent.press(button);
  expect(open).toHaveBeenCalledTimes(1);
});

test('non-iOS manual Memory follows a reversal during the same drag and never deletes on release', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  const pan = jest.spyOn(PanResponder, 'create');
  const reveal = jest.fn();
  const remove = jest.fn();
  await render(
    <SavedMemorySwipeRow
      row={manual}
      enabled
      disabled={false}
      revealed={false}
      onReveal={reveal}
      divider={false}
      onDelete={remove}
      onOpen={jest.fn()}
    />,
  );
  const handler = pan.mock.lastCall![0];
  const event = {} as Parameters<
    NonNullable<typeof handler.onPanResponderMove>
  >[0];
  const gesture = (dx: number) =>
    ({ dx, dy: 0, numberActiveTouches: 1 }) as Parameters<
      NonNullable<typeof handler.onPanResponderMove>
    >[1];
  const offset = () =>
    StyleSheet.flatten(
      screen.getByTestId(`saved-memory-swipe-${manual.id}-content`).props.style,
    ).transform[0].translateX;
  expect(
    handler.onMoveShouldSetPanResponderCapture?.(event, gesture(-15)),
  ).toBe(true);
  await act(() => {
    handler.onPanResponderGrant?.(event, gesture(-15));
    handler.onPanResponderMove?.(event, gesture(-200));
  });
  expect(offset()).toBe(-84);
  await act(() => handler.onPanResponderMove?.(event, gesture(-160)));
  expect(offset()).toBe(-44);
  expect(remove).not.toHaveBeenCalled();
  await act(() => handler.onPanResponderRelease?.(event, gesture(-160)));
  await act(() => jest.runAllTimers());
  expect(reveal).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  pan.mockRestore();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  {
    id: 'agent',
    kind: 'preference' as const,
    text: 'Synthetic preference',
    createdAt: 1,
    provenance: { sourceIds: [], reviewState: 'user_confirmed' as const },
  },
  {
    id: 'report',
    sourceKind: 'saved_generated_report' as const,
    artifactId: 'r',
    text: 'Synthetic report',
    createdAt: 1,
  },
  {
    id: 'answer',
    sourceKind: 'saved_conversation_answer' as const,
    artifactId: 'a',
    text: 'Synthetic answer',
    createdAt: 1,
  },
])(
  'Memory variant $id offers the same swipe without deleting on open',
  async row => {
    const open = jest.fn();
    const remove = jest.fn();
    await render(
      <SavedMemorySwipeRow
        row={row}
        enabled
        disabled={false}
        revealed={false}
        onReveal={jest.fn()}
        divider={false}
        onDelete={remove}
        onOpen={open}
      />,
    );
    expect(screen.getByTestId(`saved-memory-swipe-${row.id}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`saved-memory-entry-${row.id}`));
    expect(open).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  },
);
