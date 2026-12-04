import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { AppState, type AppStateStatus } from 'react-native';
import {
  Mounted,
  create,
  fixture,
} from './testSupport/overviewVisitContinuityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () =>
    require('./testSupport/overviewSnapshotSurfaceFixture')
      .overviewSnapshotSurfaceFixture,
);

test('generated Visit keeps the same card without protection probes or reads on return', async () => {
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
  const move = (phase: AppStateStatus, notifyNative = true) =>
    act(async () => {
      AppState.currentState = phase;
      for (const callback of callbacks) callback(phase);
      if (notifyNative) f.phase();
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
    const createButton = await screen.findByTestId(create);
    expect(f.confirmProtection).toHaveBeenCalledTimes(1);
    await fireEvent.press(createButton);
    const explicitChecks = f.confirmProtection.mock.calls.length;
    const question = await screen.findByTestId('inline-visit-select-0');
    const appointmentReads = f.loadAppointment.mock.calls.length;
    expect(shield().props.parkOnSameWindowDetach).toBeUndefined();
    expect(shield().props.retireOnWindowRebind).toBeUndefined();

    await move('inactive');
    await move('background');
    expect(shield().props.pointerEvents).toBeUndefined();
    expect(screen.getByTestId('inline-visit-select-0')).toBe(question);
    expect(
      screen.getByTestId('inline-visit-select-0', {
        includeHiddenElements: true,
      }),
    ).toBe(question);
    await move('inactive');
    await move('active', false);
    expect(shield().props.pointerEvents).toBeUndefined();
    const loading = t('overview.artifact.loading');
    const all = { includeHiddenElements: true };
    expect(screen.queryByText(loading, all)).toBeNull();
    expect(screen.getByTestId('inline-visit-select-0', all)).toBe(question);
    expect(f.loadAppointment).toHaveBeenCalledTimes(appointmentReads);
    await act(async () => f.phase('active'));
    expect(shield().props.pointerEvents).toBeUndefined();
    const returned = screen.getByTestId('inline-visit-select-0');
    expect(returned).toBe(question);
    expect(f.loadAppointment).toHaveBeenCalledTimes(appointmentReads);
    expect(screen.queryByText(loading, all)).toBeNull();
    expect(f.prepare).toHaveBeenCalledTimes(1);
    expect(f.confirmProtection).toHaveBeenCalledTimes(explicitChecks);

    // Same owner and phase order, but actual native protection denies it.
    await move('background');
    await move('active', false);
    await act(async () => f.protect(false));
    expect(screen.queryByTestId('inline-visit-select-0', all)).toBeNull();
    await act(async () => f.phase('active'));
    expect(screen.queryByTestId('inline-visit-select-0', all)).toBeNull();
    expect(f.loadAppointment).toHaveBeenCalledTimes(appointmentReads);
    await act(async () => f.protect(true));
    const readmitted = await screen.findByTestId('inline-visit-select-0');
    expect(readmitted).not.toBe(returned);
    expect(f.loadAppointment.mock.calls.length).toBeGreaterThan(
      appointmentReads,
    );
    expect(f.prepare).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    if (previousAppEvents) subscription.mockImplementation(previousAppEvents);
    else subscription.mockRestore();
    f.close();
  }
});
