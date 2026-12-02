import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  Alert,
  AppState,
  I18nManager,
  Platform,
  StyleSheet,
} from 'react-native';
import { appColors } from '../../layout/appColors';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import type { GeneratedReportRow } from '../types';

const row = (id: string): GeneratedReportRow => ({
  id,
  key: `conversation:${id}`,
  kind: 'possibilities',
  origin: 'conversation',
  unavailable: false,
  createdAt: '2035-01-01T00:00:00Z',
});
const first = row('first');
const second = row('second');

function touch(previousPageX: number, currentPageX: number, time: number) {
  return {
    nativeEvent: { touches: [{}] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: time,
      touchBank: [
        {
          touchActive: true,
          startPageX: 150,
          startPageY: 50,
          previousPageX,
          currentPageX,
          previousPageY: 50,
          currentPageY: 50,
          previousTimeStamp: time - 1,
          currentTimeStamp: time,
        },
      ],
    },
  };
}

async function drag(item: GeneratedReportRow, reverse = false) {
  const viewport = screen.getByTestId(`generated-report-swipe-${item.key}`);
  const start = touch(150, 150, 1);
  const early = touch(150, 132, 2);
  const move = touch(132, 102, 3);
  const end = touch(102, 85, 4);
  await act(() => {
    viewport.props.onStartShouldSetResponderCapture(start);
    expect(viewport.props.onMoveShouldSetResponderCapture(early)).toBe(true);
    viewport.props.onResponderGrant(early);
    viewport.props.onResponderMove(move);
    viewport.props.onResponderMove(end);
    if (reverse) viewport.props.onResponderMove(touch(85, 85.25, 5));
  });
  return async (cancel = false) => {
    await act(() =>
      cancel
        ? viewport.props.onResponderTerminate(end)
        : viewport.props.onResponderRelease(end),
    );
  };
}

const visibleAction = () =>
  screen.queryAllByRole('button', { name: '이 목록에서 삭제' });
const clip = (item: GeneratedReportRow) =>
  StyleSheet.flatten(
    screen.getByTestId(`generated-report-swipe-${item.key}-action-clip`, {
      includeHiddenElements: true,
    }).props.style,
  );
const x = (item: GeneratedReportRow) =>
  StyleSheet.flatten(
    screen.getByTestId(`generated-report-swipe-${item.key}-content`).props
      .style,
  )?.transform?.[0]?.translateX;

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test.each([
  ['ios', false],
  ['ios', true],
  ['android', false],
  ['android', true],
] as const)(
  'the report list uses a circular action and reveals only the right edge (%s, RTL: %s)',
  async (platform, rtl) => {
    jest.replaceProperty(Platform, 'OS', platform);
    jest.replaceProperty(I18nManager, 'isRTL', rtl);
    const anchor = rtl ? { start: 0 } : { end: 0 };
    AppState.currentState = 'active';
    const commit = jest.fn(async () => true);
    const prepare = jest.fn(async () => commit);
    const read = jest.fn(async () => null);
    const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const open = async () => ({
      list: async () => [first, second],
      read,
      prepareCatalogRemoval: prepare,
    });
    const current = jest.fn(() => true);
    const ownership = { isCurrent: current, subscribe: () => () => {} };
    const openDetail = jest.fn();
    await render(
      <GeneratedReportBrowser
        destination
        ownership={ownership}
        open={open}
        onOpenDestination={openDetail}
      />,
    );
    const viewport = await screen.findByTestId(
      `generated-report-swipe-${first.key}`,
    );
    expect(StyleSheet.flatten(viewport.props.style)).toMatchObject({
      overflow: 'hidden',
    });
    expect(clip(first)).toMatchObject({
      overflow: 'hidden',
      width: 0,
      ...anchor,
    });
    const group = screen.getByTestId('generated-report-rows');
    const face = screen.getByTestId(`generated-report-${first.key}-face`);
    const rule = screen.getByTestId(
      `generated-report-${first.key}-face-divider`,
    );
    expect(StyleSheet.flatten(group.props.style)).toEqual({
      borderRadius: 16,
      minWidth: 0,
      overflow: 'hidden',
    });
    expect(face).toHaveStyle({
      backgroundColor: appColors.surface,
      borderRadius: 0,
    });
    expect(rule).toHaveStyle({ opacity: 1 });
    expect(clip(second)?.width).toBe(0);
    expect(
      StyleSheet.flatten(
        screen.getByTestId(`generated-report-swipe-${first.key}-action-lane`, {
          includeHiddenElements: true,
        }).props.style,
      ),
    ).toMatchObject({ width: 64, position: 'absolute', ...anchor });
    expect(x(first)).toBe(0);
    expect(x(second)).toBe(0);
    expect(visibleAction()).toHaveLength(0);

    const cancelFirst = await drag(first, true);
    expect(clip(first)?.width).toBe(46.75);
    expect(x(first)).toBe(-46.75);
    expect(face).toHaveStyle({ borderRadius: 20 });
    expect(rule).toHaveStyle({ opacity: 0 });
    await cancelFirst(true);
    expect(face).toHaveStyle({ borderRadius: 0 });
    expect(rule).toHaveStyle({ opacity: 1 });
    expect(clip(first)?.width).toBe(0);
    expect(x(first)).toBe(0);

    const releaseFirst = await drag(first);
    expect(x(first)).toBe(-47);
    expect(x(second)).toBe(0);
    expect(visibleAction()).toHaveLength(0);
    expect(dialog).not.toHaveBeenCalled();
    await releaseFirst();
    await act(() => jest.advanceTimersByTime(1000));
    expect(x(first)).toBe(-64);
    expect(clip(first)?.width).toBe(64);
    expect(visibleAction()).toHaveLength(1);
    const action = visibleAction()[0]!;
    expect(
      screen.getByTestId(`generated-report-remove-${first.key}-icon`),
    ).toHaveStyle({ borderRadius: 24, width: 48, height: 48 });
    expect(action.children[1]).toHaveTextContent('삭제');
    expect(action.children[1]).toHaveStyle({
      color: appColors.secondary,
      fontSize: 11,
    });

    const releaseSecond = await drag(second);
    expect(x(second)).toBe(-47);
    await releaseSecond();
    await act(() => jest.advanceTimersByTime(1000));
    expect(x(first)).toBe(0);
    expect(x(second)).toBe(-64);
    expect(clip(first)?.width).toBe(0);
    expect(clip(second)?.width).toBe(64);
    expect(visibleAction()).toHaveLength(1);
    expect(prepare).not.toHaveBeenCalled();
    await fireEvent.press(visibleAction()[0]!);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(dialog.mock.calls[0]?.[1]).toContain('원래 대화와 답변은 남아요');
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    current.mockReturnValue(false);
    await act(async () => {
      dialog.mock.calls[0]?.[2]
        ?.find(button => button.style === 'destructive')
        ?.onPress?.();
    });
    expect(commit).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  },
);
