import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import {
  Mounted,
  create,
  fixture,
  upcoming,
} from './testSupport/overviewVisitContinuityFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

// The button is the accessible busy announcement; the visual spinner is
// deliberately hidden from VoiceOver to avoid announcing the action twice.
const visualSpinner = (id: string) =>
  screen.queryByTestId(`${id}-progress`, { includeHiddenElements: true });
function expectBusyAction(id: string) {
  expect(screen.getByTestId(id)).toHaveProp(
    'accessibilityState',
    expect.objectContaining({ busy: true, disabled: true }),
  );
  const spinner = visualSpinner(id);
  expect(spinner?.type).toBe('ActivityIndicator');
  expect(spinner).toHaveProp('accessibilityElementsHidden', true);
}

test('a widget action keeps a settled body while suppressing only its own repeat tap', async () => {
  const createVisit = jest.fn();
  const sibling = jest.fn();
  const surface = (pending: boolean) => (
    <>
      <OverviewArtifactWidget
        intent="visit-questions"
        actionBusy={pending}
        state={{
          status: 'settled',
          artifact: { editor: <Text>Synthetic saved questions</Text> },
        }}
        onCreate={createVisit}
      />
      <OverviewArtifactWidget
        intent="daily-report"
        state={{ status: 'empty' }}
        onCreate={sibling}
      />
    </>
  );
  const view = await render(surface(false));
  const button = 'overview-artifact-visit-questions-create';
  const other = 'overview-artifact-daily-report-create';
  const body = screen.getByTestId('overview-artifact-visit-questions-body');
  await fireEvent.press(screen.getByTestId(button));
  await view.rerender(surface(true));
  expect(screen.getByTestId('overview-artifact-visit-questions-body')).toBe(
    body,
  );
  expect(within(body).getByText('Synthetic saved questions')).toBeVisible();
  expectBusyAction(button);
  expect(visualSpinner(other)).toBeNull();
  await fireEvent.press(screen.getByTestId(button));
  await fireEvent.press(screen.getByTestId(other));
  expect(createVisit).toHaveBeenCalledTimes(1);
  expect(sibling).toHaveBeenCalledWith('daily-report');
  await view.rerender(surface(false));
  expect(visualSpinner(button)).toBeNull();
  expect(screen.getByTestId(button)).toBeEnabled();
});
// #3172: only the user's own generation spins or locks an action; a
// saved-report read shows its caption and leaves every action usable.
test('a saved-report read neither spins nor locks any widget action', async () => {
  const run = jest.fn();
  const body = (status: 'loading' | 'empty' | 'error') => (
    <>
      <OverviewArtifactWidget
        intent="daily-report"
        state={{ status }}
        onCreate={run}
      />
      <OverviewArtifactWidget
        intent="health-summary"
        state={{ status: 'empty' }}
        onCreate={run}
      />
    </>
  );
  const view = await render(body('loading'));
  const action = 'overview-artifact-daily-report-create';
  expect(
    screen.getByTestId('overview-artifact-daily-report-status-reserved', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  expect(visualSpinner(action)).toBeNull();
  expect(screen.getByTestId(action)).toBeEnabled();
  expect(visualSpinner('overview-artifact-health-summary-create')).toBeNull();
  await fireEvent.press(screen.getByTestId(action));
  expect(run).toHaveBeenCalledTimes(1);
  await view.rerender(body('error'));
  expect(visualSpinner(action)).toBeNull();
  expect(screen.getByTestId(action)).toBeEnabled();
  await view.rerender(body('empty'));
  await fireEvent.press(screen.getByTestId(action));
  expect(run).toHaveBeenLastCalledWith('daily-report');
  expect(run).toHaveBeenCalledTimes(2);
});

test('a held regenerate keeps the admitted questions and reports busy on its own action', async () => {
  const f = await fixture();
  let finish!: () => void;
  const held = new Promise<void>(resolve => {
    finish = resolve;
  });
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    const checkbox = await screen.findByTestId('inline-visit-select-0');
    expect(checkbox).toBeEnabled();
    if (checkbox.props.accessibilityState.checked !== true)
      await fireEvent.press(checkbox);
    expect(screen.getByTestId('inline-visit-save')).toBeEnabled();
    const before = f.loadAppointment.mock.calls.length;
    f.loadAppointment.mockImplementation(async () => {
      await held;
      return upcoming;
    });
    await fireEvent.press(
      screen.getByTestId('overview-artifact-visit-questions-create'),
    );
    const pendingCheckbox = screen.getByTestId('inline-visit-select-0');
    expect(pendingCheckbox).toBeVisible();
    expect(pendingCheckbox).toBeDisabled();
    expect(screen.getByTestId('inline-visit-save')).toBeDisabled();
    await fireEvent.press(pendingCheckbox);
    expect(screen.getByTestId('inline-visit-select-0')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ checked: true }),
    );
    const action = 'overview-artifact-visit-questions-create';
    expectBusyAction(action);
    expect(screen.getByTestId(action)).toHaveProp(
      'accessibilityLabel',
      '만드는 중',
    );
    await fireEvent.press(screen.getByTestId(action));
    await waitFor(() =>
      expect(f.loadAppointment).toHaveBeenCalledTimes(before + 1),
    );
    await act(async () => finish());
    await waitFor(() => expect(visualSpinner(action)).toBeNull());
    expect(screen.getByTestId('inline-visit-select-0')).toBeEnabled();
  } finally {
    finish();
    await view.unmount();
    f.close();
  }
});

test('Possibility shows busy only for the widget-dispatched action until it settles', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let unmount: (() => Promise<void>) | undefined;
  let dispose: (() => void) | undefined;
  try {
    const { newStore, Screen } = await openFixture(f);
    const { send } = stockSender(f);
    const heldSender: typeof send = jest.fn(async (...args) => {
      await held;
      return send(...args);
    });
    const store = newStore();
    dispose = store.dispose;
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Screen store={store} send={heldSender} />));
    const createButton = 'overview-create-possibility';
    await waitFor(() => expect(screen.getByTestId(createButton)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(createButton));
    await waitFor(() => expectBusyAction(createButton));
    await fireEvent.press(screen.getByTestId(createButton));
    expect(heldSender).toHaveBeenCalledTimes(1);
    await act(async () => release());
    await waitFor(() => expect(visualSpinner(createButton)).toBeNull());
  } finally {
    release();
    await unmount?.();
    dispose?.();
    f.close();
    AppState.currentState = previous;
  }
});
