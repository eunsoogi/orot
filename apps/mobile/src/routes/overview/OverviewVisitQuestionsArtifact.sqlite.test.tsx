import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import {
  Mounted,
  create,
  fixture,
  upcoming,
} from './testSupport/overviewVisitContinuityFixture';
import {
  notifyLocalSourceDeleted,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { visitCard } from './testSupport/overviewVisitCardAssertions';

jest.mock('../../ragConversation/conversationExecutionNative');
test('the actual Home action starts one typed request and displays the editable retained Visit without a duplicate action', async () => {
  const f = await fixture();
  const save = jest.spyOn(f.props.operations, 'save');
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(screen.getByText('아직 만든 진료 질문이 없어요.')).toBeVisible();
    expect(f.prepare).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId('inline-visit-select-0');
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(
      (
        await f.database.execute(
          'SELECT message_id FROM conversation_completions',
        )
      ).rows,
    ).toHaveLength(1);
    expect(screen.getByTestId(create)).toBeVisible();
    expect(screen.queryByText('진료에서 물어볼 질문')).toBeNull();
    expect(screen.queryByTestId('next-visit-appointment-icon')).toBeNull();
    expect(screen.queryByTestId('inline-visit-generation-details')).toBeNull();
    expect(screen.queryByText(/^기록 시각:/u)).toBeNull();
    expect(screen.getAllByTestId(create)).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
    await fireEvent.press(screen.getByTestId('inline-visit-save'));
    await waitFor(() =>
      expect(
        f.store.getSnapshot().sessions[0]?.messages[1]?.visitQuestions?.review
          .expectedSavedQuestions,
      ).toEqual([{ id: 'question-1', revision: 'saved-1' }]),
    );
    visitCard.afterSave();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        appointment: expect.objectContaining({
          id: upcoming.id,
          effectiveAt: upcoming.effectiveAt,
        }),
      }),
    );
    await act(async () => {
      f.protect(false);
    });
    expect(screen.getByTestId('inline-visit-select-0')).toBeVisible();
    await act(async () => {
      f.protect(true);
    });
    await screen.findByTestId('inline-visit-select-0');
    expect(f.prepare).toHaveBeenCalledTimes(1);
    const checks = f.sourceValid.mock.calls.length;
    // As in the App, the conversation store owner applies deletions: an
    // unnamed one withdraws the turn, and the card adds no check of its own.
    const applied = subscribeLocalSourceDeletion(
      f.store.refreshAfterSourceDeletion,
    );
    await act(async () => {
      notifyLocalSourceDeleted();
    });
    applied();
    await waitFor(() =>
      expect(screen.queryByTestId('inline-visit-select-0')).toBeNull(),
    );
    expect(f.sourceValid).toHaveBeenCalledTimes(checks);
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a changed appointment at explicit tap does not prepare another appointment or send anything', async () => {
  const f = await fixture();
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    f.loadAppointment.mockResolvedValue({
      ...upcoming,
      effectiveAt: '2038-01-02T12:00:00.000Z',
    });
    await fireEvent.press(screen.getByTestId(create));
    // Display performs no appointment read; the explicit tap checks once.
    await waitFor(() => expect(f.loadAppointment).toHaveBeenCalledTimes(1));
    expect(f.prepare).not.toHaveBeenCalled();
    expect(
      (
        await f.database.execute(
          "SELECT name FROM sqlite_master WHERE name = 'conversation_completions'",
        )
      ).rows,
    ).toHaveLength(0);
  } finally {
    await view.unmount();
    f.close();
  }
});

// PM-confirmed (a): a manual visit cannot be prepared (ineligible); without
// saved questions the card is withheld instead of a disabled action.
test('PM-confirmed (a): opening with a manual upcoming visit withholds the card without a failed result', async () => {
  const f = await fixture();
  const visit = {
    ...upcoming,
    calendarEventIdentifier: undefined,
    calendarEventSnapshot: undefined,
  };
  const view = await render(<Mounted {...f.props} appointment={visit} />);
  try {
    await waitFor(() =>
      expect(
        screen.queryByTestId('overview-artifact-visit-questions'),
      ).toBeNull(),
    );
    expect(screen.queryByTestId(create)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(f.loadAppointment).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a completed live Visit is immediately visible again on the same unchanged Overview route', async () => {
  const f = await fixture();
  let resolve!: () => void;
  const held = new Promise<void>(release => {
    resolve = release;
  });
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId('inline-visit-select-0');
    const before = f.loadAppointment.mock.calls.length;
    f.loadAppointment.mockImplementation(async () => {
      await held;
      return upcoming;
    });
    await view.rerender(<Mounted {...f.props} active={false} />);
    await view.rerender(
      <Mounted {...f.props} appointment={{ ...upcoming }} active />,
    );
    expect(screen.queryByTestId('inline-visit-select-0')).not.toBeNull();
    expect(f.loadAppointment).toHaveBeenCalledTimes(before);
    expect(f.prepare).toHaveBeenCalledTimes(1);
    // A deletion while hidden checks only the shown turn's citations. Its
    // sources still exist, so the Visit stays without an appointment read.
    await view.rerender(<Mounted {...f.props} active={false} />);
    await act(async () => notifyLocalSourceDeleted());
    await view.rerender(<Mounted {...f.props} active />);
    expect(screen.getByTestId('inline-visit-select-0')).toBeVisible();
    expect(f.loadAppointment).toHaveBeenCalledTimes(before);
  } finally {
    resolve();
    await view.unmount();
    f.close();
  }
});

test('unchanged foreground return checks neither protection nor appointment data; lock while suspended preserves the Visit', async () => {
  const listeners = new Set<(phase: AppStateStatus) => void>();
  const original = jest
    .mocked(AppState.addEventListener)
    .getMockImplementation();
  const appState = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, listener) => {
      if (event === 'change') listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  const f = await fixture();
  const move = (phase: 'active' | 'background') =>
    act(async () => {
      AppState.currentState = phase;
      for (const listener of listeners) listener(phase);
      f.phase();
    });
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId('inline-visit-select-0');
    const before = f.loadAppointment.mock.calls.length;
    await move('background');
    expect(screen.getByTestId('inline-visit-select-0')).toBeVisible();
    const checks = f.confirmProtection.mock.calls.length;
    await move('active');
    expect(f.confirmProtection).toHaveBeenCalledTimes(checks);
    expect(screen.getByTestId('inline-visit-select-0')).toBeVisible();
    expect(f.loadAppointment).toHaveBeenCalledTimes(before);
    await move('background');
    await act(async () => f.protect(false));
    await move('active');
    expect(screen.getByTestId('inline-visit-select-0')).toBeVisible();
    await act(async () => f.protect(true));
    expect(await screen.findByTestId('inline-visit-select-0')).toBeVisible();
    expect(f.loadAppointment).toHaveBeenCalledTimes(before);
    expect(f.prepare).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    if (original) appState.mockImplementation(original);
    else appState.mockRestore();
    f.close();
  }
});

test('an admitted empty Visit does not restart appointment lookup on tab return', async () => {
  const f = await fixture();
  const view = await render(<Mounted {...f.props} />);
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    const before = f.loadAppointment.mock.calls.length;
    await view.rerender(<Mounted {...f.props} active={false} />);
    await view.rerender(<Mounted {...f.props} active />);
    expect(screen.getByTestId(create)).toBeEnabled();
    expect(f.loadAppointment).toHaveBeenCalledTimes(before);
    expect(f.prepare).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    f.close();
  }
});
