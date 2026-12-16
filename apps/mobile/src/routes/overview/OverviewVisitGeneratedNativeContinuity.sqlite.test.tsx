import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { monitorOverviewCreate } from './testSupport/overviewCreateContinuity';
import {
  Mounted,
  create,
  fixture,
} from './testSupport/overviewVisitContinuityFixture';

test('generated Visit keeps the same card without protection probes or reads on return', async () => {
  const app = captureOverviewAppState();
  const f = await fixture();
  const action = monitorOverviewCreate(app, f);
  const move = (
    phase: 'active' | 'inactive' | 'background',
    notifyNative = true,
  ) =>
    act(async () => {
      app.move(phase);
      if (notifyNative) f.phase(phase);
    });
  const ownership = {
    isCurrent: () => true,
    subscribe: () => () => undefined,
  };
  const view = await render(<Mounted {...f.props} ownership={ownership} />, {
    wrapper: action.wrapper,
  });
  const shield = () =>
    screen.getByTestId('overview-visit-snapshot-surface', {
      includeHiddenElements: true,
    });
  try {
    const createButton = await screen.findByTestId(create);
    const initialReads = f.loadAppointment.mock.calls.length;
    await action.check(create);
    expect(f.loadAppointment).toHaveBeenCalledTimes(initialReads);
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.confirmProtection).not.toHaveBeenCalled();
    await fireEvent.press(createButton);
    const explicitChecks = f.confirmProtection.mock.calls.length;
    const question = await screen.findByTestId('inline-visit-select-0');
    const appointmentReads = f.loadAppointment.mock.calls.length;
    await action.check(create, () => {
      expect(screen.getByTestId('inline-visit-select-0')).toBe(question);
      expect(question).toBeVisible();
    });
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
    const loading = t('overview.widget.visit.loading');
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

    await move('background');
    await act(async () => f.protect(false));
    await move('active', false);
    expect(screen.getByTestId('inline-visit-select-0', all)).toBe(returned);
    await act(async () => f.protect(true));
    expect(screen.getByTestId('inline-visit-select-0', all)).toBe(returned);
    expect(f.loadAppointment).toHaveBeenCalledTimes(appointmentReads);
    expect(f.confirmProtection).toHaveBeenCalledTimes(explicitChecks);
  } finally {
    await view.unmount();
    app.restore();
    f.close();
  }
});
