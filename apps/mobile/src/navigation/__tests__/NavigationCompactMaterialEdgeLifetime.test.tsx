import { act, fireEvent, screen } from '@testing-library/react-native';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { cleanReviewLeaveState } from '../../routes/testSupport/savedRecordingsRouteAdaptiveTestSupport';
import {
  edgeResponder,
  mountLibrary,
  regionId,
} from '../testSupport/materialEdgeNavigation';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0, true),
);

afterEach(() => jest.restoreAllMocks());

test.each(['saved-recordings', 'manual-history', 'generated-reports'] as const)(
  'an edge captured by %s cannot survive leaving and returning to its retained route',
  async library => {
    const { controller, route, responder, requestBack } =
      await mountLibrary(library);
    const stale = edgeResponder(responder);
    expect(stale.claim(4, 24)).toBe(true);
    let child;
    if (library === 'saved-recordings') {
      await fireEvent.press(await screen.findByTestId('saved-recordings-new'));
      await screen.findByTestId('recording');
      child = controller.getSnapshot().currentRoute;
    } else {
      await act(async () => {
        child = controller.push('recording');
      });
      await screen.findByTestId('recording');
    }
    expect(child!.key).not.toBe(route.key);
    await act(async () => {
      expect(controller.reconcileNativeBack(child!.key)).toBe(true);
    });
    await reportOrdinaryPhoneGeometry();
    const fresh = edgeResponder(responder);
    await act(async () => stale.release());
    expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
    expect(requestBack).not.toHaveBeenCalled();
    expect(fresh.claim(4, 24)).toBe(true);
    await act(async () => fresh.release());
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    expect(requestBack).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ['left', leftSplitGeometry],
  ['right', openGeometry],
] as const)(
  'an old compact edge cannot resume after a measured %s rail appears and retires',
  async (_side, geometry) => {
    const { controller, route, responder, requestBack } =
      await mountLibrary('saved-recordings');
    const old = edgeResponder(responder);
    expect(old.claim(4, 24)).toBe(true);
    const sensor = screen
      .getAllByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      })
      .at(-1)!;
    await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
    expect(await screen.findByTestId('navigation-back')).toBeVisible();
    expect(screen.queryByTestId(regionId)).toBeNull();
    await reportOrdinaryPhoneGeometry();
    const fresh = edgeResponder(responder);
    await act(async () => old.release());
    expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
    expect(requestBack).not.toHaveBeenCalled();
    expect(fresh.claim(4, 24)).toBe(true);
    await act(async () => fresh.release());
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
  },
);

test('a fresh horizontal swipe uses live leave state when a guard becomes unavailable before release', async () => {
  let canLeave = true;
  const { controller, route, responder, requestBack } = await mountLibrary(
    'manual-history',
    undefined,
    {
      readState: () => ({ ...cleanReviewLeaveState.readState(), canLeave }),
    },
  );
  const edge = edgeResponder(responder);
  expect(edge.claim(4, 24)).toBe(true);
  canLeave = false;
  await act(async () => edge.release());
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
  expect(requestBack).not.toHaveBeenCalled();
});

test('a late native callback cannot slip past pending app dirty guard and its denial', async () => {
  let finish!: (decision: boolean) => void;
  const firstConfirmation = new Promise<boolean>(resolve => {
    finish = resolve;
  });
  const confirm = jest
    .fn()
    .mockReturnValueOnce(firstConfirmation)
    .mockResolvedValueOnce(true);
  const { controller, route, responder, requestBack } = await mountLibrary(
    'generated-reports',
    'health-records',
    {
      readState: () => ({
        ...cleanReviewLeaveState.readState(),
        hasUnsavedChanges: true,
      }),
      confirm,
    },
  );
  const edge = edgeResponder(responder);
  expect(edge.claim(4, 24)).toBe(true);
  await act(async () => {
    edge.release();
    expect(controller.getSnapshot().isTransitioning).toBe(true);
    expect(controller.reconcileNativeBack(route.key)).toBe(false);
  });
  await act(async () => finish(false));
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
  expect(controller.getSnapshot().isTransitioning).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
  const fresh = edgeResponder(responder);
  expect(fresh.claim(4, 24)).toBe(true);
  await act(async () => fresh.release());
  expect(controller.getSnapshot().currentRoute.name).toBe('health-records');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(requestBack).toHaveBeenCalledTimes(2);
});

test('an unrendered route round-trip does not renew the held library edge', async () => {
  const { controller, route, responder, requestBack } =
    await mountLibrary('manual-history');
  const stale = edgeResponder(responder);
  expect(stale.claim(4, 24)).toBe(true);
  await act(async () => {
    const child = controller.push('recording');
    if (!child) throw new Error('Expected a transient recording');
    expect(controller.reconcileNativeBack(child.key)).toBe(true);
    expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
    stale.release();
  });
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
  expect(requestBack).not.toHaveBeenCalled();
});

test('a benign remeasurement within the same compact route keeps its current held edge', async () => {
  const { controller, responder, requestBack } =
    await mountLibrary('manual-history');
  const current = edgeResponder(responder);
  expect(current.claim(4, 24)).toBe(true);
  await reportOrdinaryPhoneGeometry();
  await act(async () => current.release());
  expect(controller.getSnapshot().currentRoute.name).toBe('root');
  expect(requestBack).toHaveBeenCalledTimes(1);
});

test('a retired UIWindow cannot finish a swipe on a new equal-sized compact window', async () => {
  const firstWindow = '11111111-1111-4111-8111-111111111111';
  const nextWindow = '22222222-2222-4222-8222-222222222222';
  const { controller, route, responder, requestBack } =
    await mountLibrary('manual-history');
  await reportOrdinaryPhoneGeometry(firstWindow);
  const old = edgeResponder(responder);
  expect(old.claim(4, 24)).toBe(true);
  await reportOrdinaryPhoneGeometry(nextWindow);
  const fresh = edgeResponder(responder);
  expect(fresh.claim(4, 24)).toBe(true);
  await act(async () => old.release());
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
  expect(requestBack).not.toHaveBeenCalled();
  await act(async () => fresh.release());
  expect(controller.getSnapshot().currentRoute.name).toBe('root');
  expect(requestBack).toHaveBeenCalledTimes(1);
});
