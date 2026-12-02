import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, View as MockView, type AppStateStatus } from 'react-native';
import {
  Mounted,
  create,
  fixture,
} from './testSupport/overviewVisitContinuityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface: (
      props: React.ComponentProps<typeof MockView>,
    ) => <MockView {...props} />,
  }),
);

test('generated Visit shares the retained owner and rechecks protection without reading on return', async () => {
  const callbacks = new Set<(phase: AppStateStatus) => void>();
  const previousAppEvents = jest
    .mocked(AppState.addEventListener)
    .getMockImplementation();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, listener) => {
      if (event === 'change') callbacks.add(listener);
      return { remove: () => callbacks.delete(listener) };
    });
  const f = await fixture();
  const move = (phase: AppStateStatus) =>
    act(async () => {
      AppState.currentState = phase;
      for (const callback of callbacks) callback(phase);
      f.phase();
    });
  const ownership = {
    isCurrent: () => true,
    subscribe: () => () => undefined,
  };
  const view = await render(<Mounted {...f.props} ownership={ownership} />);
  const shield = () =>
    screen.getByTestId('overview-visit-snapshot-surface', {
      includeHiddenElements: true,
    });
  try {
    await fireEvent.press(await screen.findByTestId(create));
    const question = await screen.findByTestId('inline-visit-select-0');
    const appointmentReads = f.loadAppointment.mock.calls.length;
    expect(shield().props.parkOnSameWindowDetach).toBe(true);
    expect(shield().props.retireOnWindowRebind).toBe(true);

    await move('inactive');
    await move('background');
    expect(shield().props.pointerEvents).toBe('none');
    expect(screen.queryByTestId('inline-visit-select-0')).toBeNull();
    await move('inactive');
    await move('active');
    expect(shield().props.pointerEvents).toBe('auto');
    expect(screen.getByTestId('inline-visit-select-0')).toBe(question);
    expect(f.loadAppointment).toHaveBeenCalledTimes(appointmentReads);
    expect(f.prepare).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    if (previousAppEvents) subscription.mockImplementation(previousAppEvents);
    else subscription.mockRestore();
    f.close();
  }
});
