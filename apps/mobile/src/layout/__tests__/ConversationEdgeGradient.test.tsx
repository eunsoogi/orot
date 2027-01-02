import { act, fireEvent, render } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import * as Native from 'react-native';
import { ConversationEdgeGradient } from '../ConversationEdgeGradient';
import { appColorPalettes } from '../appColors';

// Inspect native decoration props; actual native drawing and resize are verified separately.
afterEach(() => jest.restoreAllMocks());

test.each(['light', 'dark'] as const)(
  'shares stronger resolved %s stops and mirrors the composer fade',
  async scheme => {
    jest.spyOn(Native, 'useColorScheme').mockReturnValue(scheme);
    jest
      .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
      .mockResolvedValue(false);
    const view = await render(
      <ConversationEdgeGradient edge="top" testID="edge" />,
    );
    const gradient = () =>
      view.getByTestId('edge-fade', { includeHiddenElements: true });
    expect(gradient().props).toMatchObject({
      decoration: {
        kind: 'conversationFade',
        edge: 'top',
        stops: [0.98, 0.78, 0.6],
      },
      inkColor: appColorPalettes[scheme].background,
    });
    await view.rerender(
      <ConversationEdgeGradient edge="bottom" testID="edge" fadeOverlap={16} />,
    );
    expect(gradient().props).toMatchObject({
      decoration: {
        kind: 'conversationFade',
        edge: 'bottom',
        stops: [0.98, 0.78, 0.6],
      },
      inkColor: appColorPalettes[scheme].background,
    });
    const backdrop = view.getByTestId('edge', { includeHiddenElements: true });
    expect(backdrop.props.pointerEvents).toBe('none');
    expect(backdrop.props.accessibilityElementsHidden).toBe(true);
    expect(StyleSheet.flatten(backdrop.props.style)).toMatchObject({
      position: 'absolute',
      top: -16,
    });
    expect(StyleSheet.flatten(backdrop.props.style).opacity).toBeUndefined();
  },
);

test('does not obscure history when reduced transparency changes before the initial query resolves', async () => {
  let resolve!: (value: boolean) => void;
  let change!: (value: boolean) => void;
  const remove = jest.fn();
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockReturnValue(
    new Promise(done => {
      resolve = done;
    }),
  );
  jest
    .spyOn(AccessibilityInfo, 'addEventListener')
    .mockImplementation((_name, callback) => {
      change = callback as (value: boolean) => void;
      return { remove };
    });
  const view = await render(
    <ConversationEdgeGradient edge="bottom" testID="edge" fadeOverlap={16} />,
  );
  await act(async () => {
    change(true);
    resolve(false);
  });
  expect(
    view.getByTestId('edge-opaque', { includeHiddenElements: true }),
  ).toBeTruthy();
  expect(
    StyleSheet.flatten(
      view.getByTestId('edge', { includeHiddenElements: true }).props.style,
    ).top,
  ).toBe(0);
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

test.each(['top', 'bottom'] as const)(
  'updates the %s native drawing geometry on repeated panel resizes without remounting',
  async edge => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
      .mockResolvedValue(false);
    const view = await render(
      <ConversationEdgeGradient edge={edge} testID="edge" fadeOverlap={16} />,
    );
    const root = view.getByTestId('edge', { includeHiddenElements: true });
    const drawing = view.getByTestId('edge-fade', {
      includeHiddenElements: true,
    });
    for (const [width, height] of [
      [320, 120],
      [760, 120],
      [760, 96],
      [0, 0],
      [320, 120],
      [320, 120],
    ]) {
      await fireEvent(root, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width, height } },
      });
      const current = view.getByTestId('edge-fade', {
        includeHiddenElements: true,
      });
      expect(current).toBe(drawing);
      expect(StyleSheet.flatten(current.props.style)).toMatchObject({
        width,
        height,
      });
      expect(root.props.pointerEvents).toBe('none');
    }
    await fireEvent(root, 'layout', {
      nativeEvent: { layout: { width: NaN, height: 96 } },
    });
    expect(StyleSheet.flatten(drawing.props.style)).toMatchObject({
      width: 320,
      height: 120,
    });
  },
);

test('retains the latest panel size while reduced transparency hides the decoration', async () => {
  let change!: (value: boolean) => void;
  jest
    .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
    .mockResolvedValue(true);
  jest
    .spyOn(AccessibilityInfo, 'addEventListener')
    .mockImplementation((_name, callback) => {
      change = callback as (value: boolean) => void;
      return { remove: jest.fn() };
    });
  const view = await render(
    <ConversationEdgeGradient edge="top" testID="edge" />,
  );
  const root = view.getByTestId('edge', { includeHiddenElements: true });
  await fireEvent(root, 'layout', {
    nativeEvent: { layout: { width: 760, height: 128 } },
  });
  expect(
    view.queryByTestId('edge-fade', { includeHiddenElements: true }),
  ).toBeNull();
  await act(async () => change(false));
  expect(
    StyleSheet.flatten(
      view.getByTestId('edge-fade', { includeHiddenElements: true }).props
        .style,
    ),
  ).toMatchObject({ width: 760, height: 128 });
  await act(async () => change(true));
  await fireEvent(root, 'layout', {
    nativeEvent: { layout: { width: 320, height: 96 } },
  });
  await act(async () => change(false));
  expect(
    StyleSheet.flatten(
      view.getByTestId('edge-fade', { includeHiddenElements: true }).props
        .style,
    ),
  ).toMatchObject({ width: 320, height: 96 });
});
