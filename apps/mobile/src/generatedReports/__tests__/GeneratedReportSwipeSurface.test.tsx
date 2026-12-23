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
import { dragReportSwipe } from '../testSupport/dragReportSwipe';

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

const visibleAction = () => screen.queryAllByRole('button', { name: '삭제' });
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

test.each([false, true])(
  'the non-iOS fallback uses a circular action and reveals only the right edge (RTL: %s)',
  async rtl => {
    jest.replaceProperty(Platform, 'OS', 'android');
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

    const cancelFirst = await dragReportSwipe(first.key, true);
    expect(clip(first)?.width).toBe(46.75);
    expect(x(first)).toBe(-46.75);
    expect(face).toHaveStyle({ borderRadius: 20 });
    expect(rule).toHaveStyle({ opacity: 0 });
    await cancelFirst(true);
    expect(face).toHaveStyle({ borderRadius: 0 });
    expect(rule).toHaveStyle({ opacity: 1 });
    expect(clip(first)?.width).toBe(0);
    expect(x(first)).toBe(0);

    const releaseFirst = await dragReportSwipe(first.key);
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

    const releaseSecond = await dragReportSwipe(second.key);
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
    expect(dialog.mock.calls[0]?.[1]).toContain('영구 삭제');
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

test.each([first, { ...first, kind: 'health_pattern' as const }])(
  '$kind exposes accessible deletion without changing its open target',
  async item => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    AppState.currentState = 'active';
    const commit = jest.fn(async () => true);
    const prepare = jest.fn(async () => commit);
    const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const openDetail = jest.fn();
    const browser = (
      <GeneratedReportBrowser
        destination
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        onOpenDestination={openDetail}
        open={async () => ({
          list: async () => [item, { ...second, unavailable: true }],
          read: async () => null,
          prepareCatalogRemoval: prepare,
        })}
      />
    );
    const original = await render(browser);
    const rowID = `generated-report-${item.key}`;
    const closedRow = await screen.findByTestId(rowID);
    expect(closedRow.props.accessibilityActions).toEqual([
      { name: 'remove-catalog-material', label: '삭제' },
    ]);
    expect(
      screen.getByTestId(`generated-report-${second.key}`).props
        .accessibilityActions,
    ).toEqual(closedRow.props.accessibilityActions);
    expect(visibleAction()).toHaveLength(0);
    await fireEvent(closedRow, 'accessibilityAction', {
      nativeEvent: { actionName: 'ignored' },
    });
    expect(prepare).not.toHaveBeenCalled();
    await fireEvent.press(closedRow);
    expect(openDetail).toHaveBeenCalledWith(item);
    const deleteAction = {
      nativeEvent: { actionName: 'remove-catalog-material' },
    };
    await fireEvent(closedRow, 'accessibilityAction', deleteAction);
    expect(prepare).not.toHaveBeenCalled();
    expect(dialog).not.toHaveBeenCalled();
    await original.unmount();
    await render(browser);
    const returnedRow = await screen.findByTestId(rowID);
    await fireEvent(returnedRow, 'accessibilityAction', deleteAction);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    await act(async () => {
      dialog.mock.calls[0]?.[2]
        ?.find(button => button.style === 'cancel')
        ?.onPress?.();
    });
    expect(commit).not.toHaveBeenCalled();
    await fireEvent(returnedRow, 'accessibilityAction', deleteAction);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(dialog).toHaveBeenCalledTimes(2);
    await act(async () => {
      dialog.mock.calls[0]?.[2]
        ?.find(button => button.style === 'destructive')
        ?.onPress?.();
      expect(commit).not.toHaveBeenCalled();
      dialog.mock.calls[1]?.[2]
        ?.find(button => button.style === 'destructive')
        ?.onPress?.();
    });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(openDetail).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(rowID)).toBeNull();
  },
);
