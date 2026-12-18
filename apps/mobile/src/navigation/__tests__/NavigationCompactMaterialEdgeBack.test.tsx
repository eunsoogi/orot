import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { requestSharedBack } from '../../../test-support/requestSharedBack';
import { cleanReviewLeaveState } from '../../routes/testSupport/savedRecordingsRouteAdaptiveTestSupport';
import {
  edgeResponder,
  mountLibrary,
  regionId,
} from '../testSupport/materialEdgeNavigation';
import { openGeometry } from '../testSupport/navigationOpenGeometry';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0, true),
);

afterEach(() => jest.restoreAllMocks());

test.each(['saved-recordings', 'manual-history', 'generated-reports'] as const)(
  '%s has a guarded compact edge after the native route is current',
  async library => {
    const { controller, route, responder, requestBack, selectTab } =
      await mountLibrary(library);
    if (library === 'saved-recordings') {
      await fireEvent.press(await screen.findByTestId('saved-recordings-new'));
      await screen.findByTestId('recording');
      const recordingKey = controller.getSnapshot().currentRoute.key;
      await act(async () => {
        expect(controller.reconcileNativeBack(recordingKey)).toBe(true);
      });
      await screen.findByTestId('recording-library-panel');
      expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
      await reportOrdinaryPhoneGeometry();
    }
    const edge = edgeResponder(responder);
    expect(edge.claim(96, 36)).toBe(false);
    expect(edge.claim(4, 16, 45)).toBe(false);
    expect(edge.claim(4, 24)).toBe(true);
    edge.cancel();
    expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
    expect(edge.claim(4, 24)).toBe(true);
    await act(async () => edge.release(24));
    expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
    expect(edge.claim(4, 24)).toBe(true);
    await act(async () => edge.release());
    expect(await screen.findByTestId('records-title')).toBeVisible();
    expect(requestBack).toHaveBeenCalledTimes(1);
    expect(selectTab).not.toHaveBeenCalled();
  },
);

test.each(['UIKit first', 'app first'] as const)(
  'does not pop twice when both edges resolve (%s)',
  async owner => {
    const { controller, route, responder, requestBack } = await mountLibrary(
      'generated-reports',
      'health-records',
    );
    const edge = edgeResponder(responder);
    expect(edge.claim(4, 24)).toBe(true);
    await act(async () => {
      if (owner === 'UIKit first') {
        expect(controller.reconcileNativeBack(route.key)).toBe(true);
        edge.release();
      } else {
        edge.release();
        expect(controller.reconcileNativeBack(route.key)).toBe(false);
      }
    });
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe('health-records'),
    );
    expect(controller.getSnapshot().routes).toHaveLength(2);
    expect(requestBack).toHaveBeenCalledTimes(owner === 'UIKit first' ? 0 : 1);
  },
);

test('the compact fallback uses the existing dirty guard and honors a declined Back', async () => {
  const confirm = jest.fn(async () => false);
  const { controller, route, responder, requestBack } = await mountLibrary(
    'manual-history',
    undefined,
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
  await act(async () => edge.release());
  expect(requestBack).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ intent: 'back', reasons: ['unsaved-changes'] }),
  );
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
});

test('a newly measured physical sidebar keeps Back and retires the compact gesture', async () => {
  const { controller, route, responder, requestBack } =
    await mountLibrary('saved-recordings');
  const edge = edgeResponder(responder);
  expect(edge.claim(4, 24)).toBe(true);
  const sensor = screen
    .getAllByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    })
    .at(-1)!;
  await fireEvent(sensor, 'geometryChange', { nativeEvent: openGeometry });
  expect(await screen.findByTestId('navigation-back')).toBeVisible();
  expect(screen.queryByTestId(regionId)).toBeNull();
  await act(async () => edge.release());
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
  expect(requestBack).not.toHaveBeenCalled();
});

test('uses the scene accessibility Escape without treating it as a touch on the material edge', async () => {
  const { controller, route, responder, requestBack } =
    await mountLibrary('saved-recordings');
  expect(controller.getSnapshot().currentRoute.key).toBe(route.key);
  // Both controls coexist. The same surface can reject a center-screen drag
  // and still accept the separate accessibility Escape event.
  expect(edgeResponder(responder).claim(100, 36)).toBe(false);
  await requestSharedBack();
  expect(await screen.findByTestId('records-title')).toBeVisible();
  expect(requestBack).toHaveBeenCalledTimes(1);
});
