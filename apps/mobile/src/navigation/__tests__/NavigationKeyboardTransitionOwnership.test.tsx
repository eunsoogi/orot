import { screen } from '@testing-library/react-native';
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
  windowHeight,
} from '../__fixtures__/keyboardReturnHarness';
import { navigationRailPresentation } from '../navigationRailPresentation';

jest.mock('react-native-safe-area-context', () =>
  (
    require('../__fixtures__/safeAreaEdgesMock') as typeof import('../__fixtures__/safeAreaEdgesMock')
  ).safeAreaEdgesMock(),
);
jest.mock('../navigationRailPresentation', () => {
  const actual = jest.requireActual<
    typeof import('../navigationRailPresentation')
  >('../navigationRailPresentation');
  return {
    ...actual,
    navigationRailPresentation: jest.fn(actual.navigationRailPresentation),
  };
});

const k = keyboardHeight;
/** Root padding, the bottom edge the tab bar reserves, and the keyboard
 * height the tab bar lays out its rail with. */
function observed() {
  const calls = jest.mocked(navigationRailPresentation).mock.calls;
  return [
    rootPadding(),
    screen.getByTestId('navigation-action-bar-safe-area').props
      .accessibilityHint,
    calls[calls.length - 1]?.[1],
  ];
}
const open = [k, '', k];
const closed = [0, 'bottom', 0];

/**
 * The root and the tab bar follow one ownership-checked keyboard state. A did
 * notification on its own is an ordinary transition, while an opposite did
 * that arrives during a newer will is a late notification of an earlier one.
 * Synthetic keyboard, focus and AppState events only.
 */
describe('navigation keyboard transitions and the tab bar', () => {
  beforeEach(installKeyboardReturnHarness);
  afterEach(() => jest.restoreAllMocks());

  it('accepts a lone did notification after a completed transition', async () => {
    await renderRoot(true);
    await emitKeyboard('keyboardWillShow', keyboardEvent(dockedFrame));
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await emitKeyboard('keyboardDidHide', keyboardEvent(emptyFrame));
    expect(observed()).toEqual(closed);

    await emitKeyboard('keyboardWillHide', keyboardEvent(emptyFrame));
    await emitKeyboard('keyboardDidHide', keyboardEvent(emptyFrame));
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect(observed()).toEqual(open);
  });

  it('accepts a new focused did-show after a released missed hide', async () => {
    await renderRoot(true);
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    await waitForMissedHideGrace();
    expect(observed()).toEqual(closed);

    setInputFocused(true);
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    expect(observed()).toEqual(open);
  });

  it('accepts a lone did-show after a return that had no keyboard', async () => {
    await renderRoot(true);
    await moveAppState('inactive', 'background');
    setInputFocused(false);
    await moveAppState('active');
    await waitForMissedHideGrace();
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));

    expect(observed()).toEqual(open);
  });

  it('keeps the tab bar keyboard height when another app keyboard changes', async () => {
    await renderRoot(true);
    await emitKeyboard('keyboardDidShow', keyboardEvent(dockedFrame));
    const foreign = {
      ...dockedFrame,
      screenY: windowHeight - 260,
      height: 260,
    };
    await emitKeyboard('keyboardDidShow', keyboardEvent(foreign, false));
    expect(observed()).toEqual(open);
    await emitKeyboard('keyboardDidHide', keyboardEvent(emptyFrame, false));
    expect(observed()).toEqual(open);
    // An empty local did-show does not zero the height either.
    await emitKeyboard('keyboardDidShow', keyboardEvent(emptyFrame));
    expect(observed()).toEqual(open);
  });
});
