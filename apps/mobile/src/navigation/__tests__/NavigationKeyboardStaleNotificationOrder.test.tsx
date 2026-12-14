import { act, screen } from '@testing-library/react-native';
import {
  dockedFrame,
  emitKeyboard,
  emptyFrame,
  installKeyboardReturnHarness,
  keyboardEvent,
  moveAppState,
  renderRoot,
  rootPadding,
  setInputFocused,
  waitForMissedHideGrace,
  windowHeight,
} from '../__fixtures__/keyboardReturnHarness';

jest.mock('react-native-safe-area-context', () =>
  (
    require('../__fixtures__/safeAreaEdgesMock') as typeof import('../__fixtures__/safeAreaEdgesMock')
  ).safeAreaEdgesMock(),
);

describe('stale keyboard notification order in the navigation root', () => {
  beforeEach(installKeyboardReturnHarness);
  afterEach(() => jest.restoreAllMocks());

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
});
