import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Button, Dimensions, StyleSheet } from 'react-native';
import { AiFeatureFlowScreen } from '../../aiFeatures/integration/AiFeatureFlowScreen';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import type { NavigationController } from '../../navigation/navigationController';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { restored } from '../testSupport/savedSummaryRouteFixture';

const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
let activeGeometry = geometry(1280, false);
let routeController: NavigationController<AppNavigationRoute> | undefined;

mockMeasureInWindow(function (
  this: { readonly props: { readonly testID?: string } },
  callback,
) {
  const testID = this.props.testID ?? '';
  const routeKey = routeController?.getSnapshot().currentRoute.key;
  if (testID === `navigation-route-columns-${routeKey}-host`) {
    callback(
      activeGeometry.windowBounds.x,
      0,
      activeGeometry.windowBounds.width,
      600,
    );
    return;
  }
  if (testID === 'summary-history-columns-frame-host') {
    const parentPanel = routeKey
      ? screen.queryByTestId(`navigation-route-columns-${routeKey}-primary`)
      : null;
    if (parentPanel) {
      const parentLayout = screen.getByTestId(
        `navigation-route-columns-${routeKey}`,
      );
      const panelStyle = StyleSheet.flatten(parentPanel.props.style);
      const layoutStyle = StyleSheet.flatten(parentLayout.props.style);
      callback(
        activeGeometry.windowBounds.x + Number(layoutStyle.marginStart ?? 0),
        0,
        Number(panelStyle.width ?? 0),
        600,
      );
      return;
    }
    callback(
      activeGeometry.windowBounds.x,
      0,
      activeGeometry.windowBounds.width,
      600,
    );
  }
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const safeInsets = { top: 0, left: 0, right: 0, bottom: 34 };
  return {
    SafeAreaInsetsContext: React.createContext(safeInsets),
    useSafeAreaInsets: () => safeInsets,
    SafeAreaProvider: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

function geometry(width: number, divided: boolean): NavigationGeometryPayload {
  return {
    windowBounds: { x: 0, y: 0, width, height: 600 },
    safeAreaInsets: noInsets,
    reservedRegionsSupported: divided,
    reservedRegions: divided
      ? [
          {
            id: 'duo-division',
            kind: 'division',
            frame: { x: width / 2 - 10, y: 0, width: 20, height: 600 },
            margins: noInsets,
            isActive: true,
          },
        ]
      : [],
  };
}

function viewport(width: number) {
  return { ...originalWindow, width, height: 600, scale: 1, fontScale: 1 };
}

function columnsAxis() {
  return StyleSheet.flatten(
    screen.getByTestId('summary-history-columns').props.style,
  )?.flexDirection;
}

beforeEach(() => {
  routeController = undefined;
  activeGeometry = geometry(1280, false);
  Dimensions.set({ window: viewport(1280), screen: viewport(1280) });
});

afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

test('keeps the saved summary list selectable across expanded and narrow production routes', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  routeController = controller;
  const onRestoreSummary = jest.fn();
  const services = {
    summaryHistory: {
      list: async () => [
        {
          id: 'saved-summary',
          createdAt: '2035-01-01T00:00:00Z',
          modelName: 'Synthetic',
        },
      ],
      read: async () => restored,
    },
  } as unknown as AiFeatureServices;
  const rootTabs = {
    activeTab: 'conversation' as const,
    onSelect: () => undefined,
  };

  await render(
    <NavigationRouteAdapter
      contentLayoutOwner={appContentLayoutOwner}
      controller={controller}
      rootTabs={route => (route.name === 'root' ? rootTabs : undefined)}
    >
      {actions =>
        actions.route.name === 'root' ? (
          <Button
            title="Open saved summaries"
            testID="open-saved-summaries"
            onPress={() => actions.push('summary-history')}
          />
        ) : actions.route.name === 'summary-history' ? (
          <AiFeatureFlowScreen
            route="summary-history"
            navigationRouteKey={actions.route.key}
            onFeatureNavigationStateChange={() => undefined}
            onRestoreSummary={onRestoreSummary}
            onBack={() => undefined}
            onOpenDiseaseHypotheses={() => undefined}
            onOpenExternalEvidence={() => undefined}
            onOpenProviderSelection={() => undefined}
            onOpenSource={() => undefined}
            resolveSelectedAi={async () => ({ status: 'selection-required' })}
            confirmConsent={async () => true}
            selectedAiRevision={0}
            services={services}
            onOpenArticle={() => undefined}
          />
        ) : null
      }
    </NavigationRouteAdapter>,
  );

  await fireEvent.press(screen.getByTestId('open-saved-summaries'));
  await fireEvent.press(
    await screen.findByRole('button', { name: /Synthetic/ }),
  );
  await waitFor(() => expect(onRestoreSummary).toHaveBeenCalledWith(restored));

  activeGeometry = geometry(1280, true);
  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  await fireEvent(sensor, 'geometryChange', { nativeEvent: activeGeometry });

  expect(columnsAxis()).toBe('column');
  await fireEvent.press(screen.getByRole('button', { name: /Synthetic/ }));
  await waitFor(() => expect(onRestoreSummary).toHaveBeenCalledTimes(2));

  activeGeometry = geometry(640, false);
  await act(async () => {
    Dimensions.set({ window: viewport(640), screen: viewport(640) });
    await fireEvent(sensor, 'geometryChange', { nativeEvent: activeGeometry });
  });
  expect(columnsAxis()).toBe('column');
  await fireEvent.press(screen.getByRole('button', { name: /Synthetic/ }));
  await waitFor(() => expect(onRestoreSummary).toHaveBeenCalledTimes(3));
});
