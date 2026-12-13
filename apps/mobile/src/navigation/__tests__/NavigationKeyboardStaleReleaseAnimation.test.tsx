import { act, renderHook } from '@testing-library/react-native';
import { LayoutAnimation } from 'react-native';
import {
  dockedFrame,
  emitKeyboard,
  emptyFrame,
  installKeyboardReturnHarness,
  keyboardEvent,
  keyboardHeight,
  moveAppState,
  renderRoot,
  rootPadding,
  setInputFocused,
  waitForMissedHideGrace,
} from '../__fixtures__/keyboardReturnHarness';
import {
  missedKeyboardHideGraceMs,
  useDockedKeyboardPadding,
} from '../useDockedKeyboardPadding';

jest.mock('react-native-safe-area-context', () =>
  (
    require('../__fixtures__/safeAreaEdgesMock') as typeof import('../__fixtures__/safeAreaEdgesMock')
  ).safeAreaEdgesMock(),
);

describe('stale keyboard inset release animation', () => {
  beforeEach(installKeyboardReturnHarness);
  afterEach(() => jest.restoreAllMocks());

  it('animates a stale inset release once with the last local hide timing', async () => {
    await renderRoot();
    const animate = jest.spyOn(LayoutAnimation, 'configureNext');
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await emitKeyboard('keyboardWillHide', {
      duration: 173,
      easing: 'linear',
      startCoordinates: emptyFrame,
      endCoordinates: emptyFrame,
      isEventFromThisApp: true,
    });
    const normalHide = animate.mock.calls.at(-1)?.[0];
    expect(normalHide).toMatchObject({
      duration: 173,
      update: { type: 'linear' },
    });
    await emitKeyboard('keyboardDidHide', keyboardEvent(emptyFrame));
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    jest.useFakeTimers();
    await moveAppState('active');
    animate.mockClear();
    expect(rootPadding()).toBe(keyboardHeight);
    try {
      await act(() => {
        jest.advanceTimersByTime(missedKeyboardHideGraceMs - 1);
      });
      expect(rootPadding()).toBe(keyboardHeight);
      expect(animate).not.toHaveBeenCalled();
      await act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(rootPadding()).toBe(0);
      expect(animate.mock.calls).toEqual([[normalHide]]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not animate a return without a keyboard or a return that regains focus', async () => {
    await renderRoot();
    const animate = jest.spyOn(LayoutAnimation, 'configureNext');
    await moveAppState('inactive', 'active');
    await waitForMissedHideGrace();
    expect(rootPadding()).toBe(0);
    expect(animate).not.toHaveBeenCalled();

    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    setInputFocused(true);
    animate.mockClear();
    await waitForMissedHideGrace();
    expect(rootPadding()).toBe(keyboardHeight);
    expect(animate).not.toHaveBeenCalled();
  });

  it('does not re-render the keyboard hook when there is no retained keyboard', async () => {
    const animate = jest.spyOn(LayoutAnimation, 'configureNext');
    const renders = jest.fn();
    await renderHook(() => {
      renders();
      return useDockedKeyboardPadding();
    });
    setInputFocused(false);
    renders.mockClear();
    await moveAppState('inactive', 'active');
    await waitForMissedHideGrace();
    expect(renders).not.toHaveBeenCalled();
    expect(animate).not.toHaveBeenCalled();
  });

  it('uses the standard keyboard timing without a prior local hide', async () => {
    await renderRoot();
    const animate = jest.spyOn(LayoutAnimation, 'configureNext');
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    animate.mockClear();
    await waitForMissedHideGrace();
    expect(rootPadding()).toBe(0);
    expect(animate.mock.calls).toEqual([
      [
        expect.objectContaining({
          duration: 250,
          update: { duration: 250, type: LayoutAnimation.Types.keyboard },
        }),
      ],
    ]);
  });
});
