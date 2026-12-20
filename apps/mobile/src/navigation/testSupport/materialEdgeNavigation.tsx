import '../../routes/testSupport/mockIdleTranscription';
import { render, screen } from '@testing-library/react-native';
import { PanResponder, Text } from 'react-native';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { RecordingSelectionProvider } from '../../recording/RecordingSelectionContext';
import { SavedRecordingsRoute } from '../../routes/SavedRecordingsRoute';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import {
  cleanReviewLeaveState,
  createLibraryService,
} from '../../routes/testSupport/savedRecordingsRouteAdaptiveTestSupport';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import type { NavigationLeaveStateSource } from '../navigationRouteContracts';
import { createNavigationController } from '../navigationController';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';

export const regionId = 'navigation-compact-back-gesture-region';
const touch = (pageX: number) =>
  ({ nativeEvent: { pageX, touches: [{}] } }) as never;
const movement = (dx: number, dy = 0) =>
  ({ dx, dy, numberActiveTouches: 1 }) as never;

export function edgeResponder(
  responder: jest.SpiedFunction<typeof PanResponder.create>,
) {
  const region = screen.getByTestId(regionId);
  const index = responder.mock.results.findIndex(
    item =>
      item.type === 'return' &&
      item.value.panHandlers.onMoveShouldSetResponderCapture ===
        region.props.onMoveShouldSetResponderCapture,
  );
  const handler = responder.mock.calls[index]?.[0];
  const start = handler?.onStartShouldSetPanResponderCapture;
  const move = handler?.onMoveShouldSetPanResponderCapture;
  const release = handler?.onPanResponderRelease;
  const terminate = handler?.onPanResponderTerminate;
  if (!start || !move || !release || !terminate) {
    throw new Error(
      'Compact material edge exists without an attached responder',
    );
  }
  return {
    claim(pageX: number, dx: number, dy = 0) {
      start(touch(pageX), movement(0));
      return move(touch(pageX), movement(dx, dy));
    },
    release(dx = 180) {
      release(touch(4), movement(dx));
    },
    cancel() {
      terminate(touch(4), movement(8));
    },
  };
}

export async function mountLibrary(
  library: AppNavigationRoute,
  parent?: AppNavigationRoute,
  leaveState: NavigationLeaveStateSource<AppNavigationRoute> = cleanReviewLeaveState,
) {
  const responder = jest.spyOn(PanResponder, 'create');
  const controller = createNavigationController<AppNavigationRoute>('root');
  if (parent) controller.push(parent);
  const route = controller.push(library)!;
  const requestBack = jest.spyOn(controller, 'requestBack');
  const libraryService = createLibraryService();
  const selectTab = jest.fn();
  await render(
    <RecordingSelectionProvider>
      <NavigationRouteAdapter
        compactChrome
        controller={controller}
        leaveState={leaveState}
        rootTabs={item =>
          item.name === 'root'
            ? { activeTab: 'records', onSelect: selectTab }
            : undefined
        }
        surface={NavigationGlassFallbackSurface}
      >
        {actions =>
          actions.route.name === 'saved-recordings' ? (
            <SavedRecordingsRoute
              actions={actions}
              libraryService={libraryService}
            />
          ) : (
            <Text
              testID={
                actions.route.name === 'root'
                  ? 'records-title'
                  : actions.route.name
              }
            >
              {actions.route.name}
            </Text>
          )
        }
      </NavigationRouteAdapter>
    </RecordingSelectionProvider>,
  );
  await reportOrdinaryPhoneGeometry();
  await screen.findByTestId(regionId);
  expect(screen.queryByTestId('navigation-back')).toBeNull();
  return { controller, route, responder, requestBack, selectTab };
}
