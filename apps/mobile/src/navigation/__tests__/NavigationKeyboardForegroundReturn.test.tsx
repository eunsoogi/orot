import { act, screen } from '@testing-library/react-native';
import type { AppStateStatus } from 'react-native';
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
  seedGlobalKeyboardCache,
  setInputFocused,
  waitForMissedHideGrace,
  windowHeight,
} from '../__fixtures__/keyboardReturnHarness';
import { dockedKeyboardPadding } from '../useDockedKeyboardPadding';

jest.mock('react-native-safe-area-context', () =>
  (
    require('../__fixtures__/safeAreaEdgesMock') as typeof import('../__fixtures__/safeAreaEdgesMock')
  ).safeAreaEdgesMock(),
);

/**
 * The navigation root wraps every route. On a return from the app switcher
 * React Native can report a keyboard frame converted into a key window that
 * does not exist yet, which arrives as all zeros. The root must not pad every
 * route out of view (the black screen on return). React Native's global
 * keyboard cache also records other apps' keyboards, so only this app's own
 * events may move the padding. Synthetic keyboard events only.
 */
describe('navigation root keyboard clearance across an app switcher return', () => {
  beforeEach(installKeyboardReturnHarness);
  afterEach(() => jest.restoreAllMocks());

  it('keeps every route on screen when the return reports an empty keyboard frame', async () => {
    await renderRoot();
    await moveAppState('inactive', 'background');
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    await moveAppState('active');

    expect(rootPadding()).toBe(0);
    expect(screen.getByText('home')).toBeVisible();
  });

  it('repairs a rejected return frame from the following did-show frame', async () => {
    await renderRoot();
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    expect(rootPadding()).toBe(0);

    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect(rootPadding()).toBe(keyboardHeight);
  });

  it('ignores another app keyboard, cached before mount or shown while away', async () => {
    seedGlobalKeyboardCache(true);
    await renderRoot();
    expect(rootPadding()).toBe(0);
    await moveAppState('inactive');
    await emitKeyboard('keyboardWillShow', keyboardEvent(dockedFrame, false));
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame, false));
    await moveAppState('active');

    expect(rootPadding()).toBe(0);
  });

  type Step = AppStateStatus | [string, typeof dockedFrame, boolean?];
  const k = keyboardHeight;
  it.each<[string, Step[], number[]]>([
    [
      'a local keyboard stays through the switcher until its own hide',
      [['keyboardDidShow', dockedFrame], 'inactive', 'background', 'active'],
      [k, k, k, k],
    ],
    [
      'another app hide does not erase the local keyboard on return',
      [
        ['keyboardDidShow', dockedFrame],
        ['keyboardDidHide', emptyFrame, false],
        'inactive',
        'active',
      ],
      [k, k, k, k],
    ],
    [
      'a late empty did-show keeps the valid local frame',
      [
        ['keyboardWillShow', dockedFrame],
        ['keyboardDidShow', emptyFrame],
      ],
      [k, k],
    ],
    [
      'activation between will-show and did-show does not flip the padding',
      [
        ['keyboardWillShow', dockedFrame],
        'active',
        ['keyboardDidShow', dockedFrame],
      ],
      [k, k, k],
    ],
    [
      'activation between will-hide and did-hide does not revive the padding',
      [
        ['keyboardDidShow', dockedFrame],
        ['keyboardWillHide', emptyFrame],
        'active',
        ['keyboardDidHide', emptyFrame],
      ],
      [k, 0, 0, 0],
    ],
  ])('%s', async (_name, steps, expected) => {
    await renderRoot();
    const observed: number[] = [];
    for (const step of steps) {
      if (typeof step === 'string') await moveAppState(step);
      else await emitKeyboard(step[0], keyboardEvent(step[1], step[2] ?? true));
      observed.push(rootPadding());
    }
    expect(observed).toEqual(expected);
  });

  it('releases a missed hide on return when no input has focus, with the tab bar', async () => {
    await renderRoot(true);
    const bar = () => screen.getByTestId('navigation-action-bar-safe-area');
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect(bar().props.accessibilityHint).toBe('');
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    expect(rootPadding()).toBe(keyboardHeight);
    await waitForMissedHideGrace();

    expect(rootPadding()).toBe(0);
    // The bar reclaims the bottom edge together with the root.
    expect(bar().props.accessibilityHint).toBe('bottom');
  });

  it('still releases a missed hide when an empty or undocked show arrives in the grace', async () => {
    await renderRoot(true);
    const bar = () =>
      screen.getByTestId('navigation-action-bar-safe-area').props
        .accessibilityHint;
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    await emitKeyboard(
      'keyboardDidShow',
      keyboardEvent({ ...dockedFrame, screenY: 100 }),
    );
    await waitForMissedHideGrace();

    expect([rootPadding(), bar()]).toEqual([0, 'bottom']);
  });

  it('ignores late local notifications of an earlier transition, with the tab bar', async () => {
    await renderRoot(true);
    const bar = () =>
      screen.getByTestId('navigation-action-bar-safe-area').props
        .accessibilityHint;
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    await waitForMissedHideGrace();
    // A late did-show of the keyboard released above.
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect([rootPadding(), bar()]).toEqual([0, 'bottom']);

    setInputFocused(true);
    await emitKeyboard('keyboardWillShow', keyboardEvent(dockedFrame));
    // A late did-hide of the earlier keyboard after the new will-show.
    await emitKeyboard('keyboardDidHide', keyboardEvent(emptyFrame));
    expect([rootPadding(), bar()]).toEqual([keyboardHeight, '']);
  });

  it('does not let an unfocused 321pt did-show renew the return grace', async () => {
    await renderRoot(true);
    const frame = {
      ...dockedFrame,
      height: 321,
      screenY: windowHeight - 321,
    };
    await emitKeyboard('keyboardDidShow', keyboardEvent(frame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 250)));
    await emitKeyboard('keyboardDidShow', keyboardEvent(frame));
    expect(rootPadding()).toBe(321);
    await waitForMissedHideGrace();

    expect(rootPadding()).toBe(0);
    expect(
      screen.getByTestId('navigation-action-bar-safe-area').props
        .accessibilityHint,
    ).toBe('bottom');
  });

  it('lets a lone did-hide clear the old keyboard after an empty will-show', async () => {
    await renderRoot(true);
    const frame = {
      ...dockedFrame,
      height: 321,
      screenY: windowHeight - 321,
    };
    await emitKeyboard('keyboardDidShow', keyboardEvent(frame));
    expect(rootPadding()).toBe(321);
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    await emitKeyboard('keyboardDidHide', keyboardEvent(emptyFrame));

    expect(rootPadding()).toBe(0);
    expect(
      screen.getByTestId('navigation-action-bar-safe-area').props
        .accessibilityHint,
    ).toBe('bottom');
  });

  it('still accepts the focused did-show after an empty return will-show', async () => {
    await renderRoot();
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    await emitKeyboard('keyboardWillShow', keyboardEvent(emptyFrame));
    setInputFocused(true);
    const next = {
      ...dockedFrame,
      height: 321,
      screenY: windowHeight - 321,
    };
    await emitKeyboard('keyboardDidShow', keyboardEvent(next));
    await waitForMissedHideGrace();

    expect(rootPadding()).toBe(321);
  });

  it('keeps the keyboard when focus is restored just after activation', async () => {
    await renderRoot();
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    setInputFocused(true);
    await waitForMissedHideGrace();

    expect(rootPadding()).toBe(keyboardHeight);
  });

  it('still clears an ordinary docked keyboard and releases it on hide', async () => {
    await renderRoot();
    await emitKeyboard('keyboardWillShow', keyboardEvent(dockedFrame));
    expect(rootPadding()).toBe(keyboardHeight);

    await emitKeyboard('keyboardWillHide', keyboardEvent(emptyFrame));
    expect(rootPadding()).toBe(0);
  });
});

describe('docked keyboard padding', () => {
  it('pads only for a docked keyboard and never by more than its height', () => {
    const frame = { screenX: 0, screenY: 500, width: 390, height: 300 };
    const pad = (keyboard: typeof frame, height = 800) =>
      dockedKeyboardPadding({ y: 0, height }, keyboard, 800);
    expect(pad(frame)).toBe(300);
    expect(pad(emptyFrame)).toBe(0);
    // Not docked to the bottom edge: floating or converted into another window.
    expect(pad({ ...frame, screenY: 100 })).toBe(0);
    expect(pad(frame, 1200)).toBe(300);
  });
});
