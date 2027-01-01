import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { OverviewDailyReportNativeBody } from './OverviewDailyReportNativeBody';
import { retainDailyReportPublication } from './retainDailyReportPublication';
import { createOverviewDailyPublication } from './overviewDailyPublication';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import { starting } from './testSupport/overviewCreateBeforeReadyFixture';
import { installReportProtection } from './testSupport/summaryProtection';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';
function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}
const detail = 'overview-daily-report-detail';
const regeneration = 'overview-daily-report-regenerate';
const details = 'overview-artifact-daily-report-details';

/** The saved report remains readable while the selected conversation model is checked. */
test.each(['ready', 'denied', 'reselected', 'changed', 'failed'] as const)(
  'a saved Daily regeneration requires usable current model admission before and during the record read: %s',
  async result => {
    const initial = AppState.currentState;
    AppState.currentState = 'active';
    const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
    installReportProtection();
    const fixture = await dailyArtifactFixture();
    const check = deferred<'today'>();
    const eligibility = jest.fn(() => check.promise);
    const held = result === 'changed' || result === 'failed';
    if (held)
      Object.assign(fixture.services, {
        overviewDailyEligibility: eligibility,
      });
    const continuous = result === 'denied' || result === 'failed';
    const store = continuous ? fixture.retention.store : fixture.store;
    if (continuous) {
      expect(store.continuous).toBe(true);
      await store.synchronizeModel();
    }
    const selection = starting(store, {
      modelSelectionPending: true,
      modelSelectionAdmissionRevision: 1,
    });
    const dispatch = jest.spyOn(selection.store, 'sendPrompt');
    const seeded = fixture.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (seeded.status !== 'started')
      throw new Error('Cannot seed Daily report');
    await seeded.result;
    const prior = await fixture.reportStorage.lookup(identity);
    expect(prior.status).toBe('saved');
    if (prior.status !== 'saved') throw new Error('Missing Daily report');
    const view = await render(
      <Mounted active store={selection.store} services={fixture.services} />,
    );
    try {
      await fireEvent.press(await screen.findByTestId(details));
      expect(await screen.findByTestId(detail)).toBeVisible();
      const unavailable = screen.queryByTestId(regeneration);
      if (unavailable) await fireEvent.press(unavailable);
      expect(screen.getByTestId(detail)).toBeVisible();
      expect(unavailable).toBeNull();
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      expect(await fixture.reportStorage.lookup(identity)).toEqual(prior);
      if (result === 'denied') {
        await selection.become({
          modelSelectionFailed: true,
          modelSelectionAdmissionRevision: 1,
        });
        expect(screen.queryByTestId(regeneration)).toBeNull();
        expect(screen.getByTestId(detail)).toBeVisible();
        expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      }
      await selection.become({
        modelSelectionAdmissionRevision: result === 'reselected' ? 2 : 1,
      });
      const ready = await screen.findByTestId(regeneration);
      expect(ready).toBeEnabled();
      expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
      await fireEvent.press(ready);
      if (held) {
        await waitFor(() => expect(eligibility).toHaveBeenCalledTimes(1));
        await fireEvent.press(ready);
        expect(screen.getByTestId(detail)).toBeVisible();
        await selection.become({
          modelSelectionFailed: result === 'failed',
          modelSelectionAdmissionRevision: result === 'failed' ? 1 : 2,
        });
        await act(async () => check.resolve('today'));
        expect(dispatch).not.toHaveBeenCalled();
        expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
        expect(screen.getByTestId(detail)).toBeVisible();
        expect(await fixture.reportStorage.lookup(identity)).toEqual(prior);
        if (result === 'failed')
          await selection.become({ modelSelectionAdmissionRevision: 1 });
        await fireEvent.press(await screen.findByTestId(regeneration));
      }
      await waitFor(() =>
        expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1),
      );
      await act(async () => {
        await fixture.services.sendRagMessage.mock.results[0]!.value;
      });
      expect(fixture.services.sendRagMessage.mock.calls[0]?.[4]).toMatchObject({
        regenerateDailyReport: {
          identity,
          runId: prior.runId,
          revision: prior.revision,
        },
      });
      expect(await fixture.reportStorage.lookup(identity)).toMatchObject({
        status: 'saved',
        revision: prior.revision + 1,
      });
    } finally {
      await view.unmount();
      fixture.close();
      clock.mockRestore();
      AppState.currentState = initial;
    }
  },
);
/** The pushed detail uses its live retained lease and actual saved report, but
 * the selected conversation has not completed its initial model check. */
test('the shared Daily route keeps the saved detail usable without offering a pending no-op', async () => {
  const initialPhase = AppState.currentState;
  AppState.currentState = 'active';
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  installReportProtection();
  const fixture = await dailyArtifactFixture();
  const store = fixture.retention.store;
  expect(store.continuous).toBe(true);
  await store.synchronizeModel();
  const selection = starting(store, {
    modelSelectionPending: true,
    modelSelectionAdmissionRevision: 1,
  });
  const seeded = fixture.services.dailyReport.start(identity, {
    kind: 'reuse_or_generate',
  });
  if (seeded.status !== 'started') throw new Error('Cannot seed Daily report');
  await seeded.result;
  const receipt = await fixture.services.dailyReport.lookup(
    identity,
    undefined,
    'overview-presentation',
  );
  if (receipt.status !== 'saved') throw new Error('Missing saved Daily report');
  const initial = {
    status: 'saved' as const,
    value: receipt,
    presentationOwner: receipt.presentationOwner,
  };
  const navigation = createNavigationController<AppNavigationRoute>('root');
  const origin = navigation.getSnapshot().currentRoute;
  const detailRoute = navigation.push('overview-daily-summary')!;
  const lease = retainDailyReportPublication({
    navigation,
    origin,
    detail: detailRoute,
    initial,
    published: () => initial,
  });
  if (!lease) throw new Error('Missing retained Daily lease');
  const sessionId = store.getSnapshot().activeId;
  const publication = createOverviewDailyPublication();
  const begin = jest.spyOn(lease, 'beginUpdate');
  const permission = deferred<void>();
  const confirm = jest.fn(async () => {
    await permission.promise;
    return true;
  });
  const view = await render(
    <OverviewDailyReportNativeBody
      lease={lease}
      sharedPublication={publication}
      store={selection.store}
      sessionId={sessionId}
      sessionCurrent={() => true}
      isCurrent={() => true}
      confirmProtection={confirm}
      onOpenSource={jest.fn()}
      services={fixture.services}
    />,
  );
  try {
    const body = await screen.findByTestId('overview-analysis-daily-summary');
    expect(body).toBeVisible();
    const offered = screen.queryByTestId(regeneration);
    if (offered) await fireEvent.press(offered);
    expect(screen.getByTestId('overview-analysis-daily-summary')).toBe(body);
    expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
    expect(offered).toBeNull();
    expect(begin).not.toHaveBeenCalled();
    await selection.become({
      modelSelectionFailed: true,
      modelSelectionAdmissionRevision: 1,
    });
    expect(screen.queryByTestId(regeneration)).toBeNull();
    expect(screen.getByTestId('overview-analysis-daily-summary')).toBe(body);
    await selection.become({ modelSelectionAdmissionRevision: 2 });
    expect(await screen.findByTestId(regeneration)).toBeEnabled();
    expect(screen.getByTestId('overview-analysis-daily-summary')).toBe(body);
    expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId(regeneration));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await selection.become({ modelSelectionAdmissionRevision: 3 });
    await act(async () => permission.resolve());
    expect(begin).not.toHaveBeenCalled();
    expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
    expect(screen.getByTestId('overview-analysis-daily-summary')).toBe(body);
    await fireEvent.press(await screen.findByTestId(regeneration));
    await waitFor(() =>
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1),
    );
    await act(async () => {
      await fixture.services.sendRagMessage.mock.results[0]!.value;
    });
    expect(begin).toHaveBeenCalledTimes(1);
    expect(await fixture.reportStorage.lookup(identity)).toMatchObject({
      status: 'saved',
      revision: receipt.revision + 1,
    });
  } finally {
    permission.resolve();
    await view.unmount();
    fixture.close();
    clock.mockRestore();
    AppState.currentState = initialPhase;
  }
});
