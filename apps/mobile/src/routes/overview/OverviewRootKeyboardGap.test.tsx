import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { AiFeatureSharedNavigationStateProvider } from '../../aiFeatures/integration/AiFeatureSharedNavigationState';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import {
  dockedFrame,
  emitKeyboard,
  emptyFrame,
  installKeyboardReturnHarness,
  keyboardEvent,
  keyboardHeight,
  rootPadding,
  windowHeight,
} from '../../navigation/__fixtures__/keyboardReturnHarness';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import { AppConversationScene } from '../AppConversationScene';
import type { AppNavigationRoute } from '../appNavigationRoute';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

beforeEach(installKeyboardReturnHarness);
afterEach(() => jest.restoreAllMocks());

test('the Overview root keeps the composer gap when the root resizes before the keyboard guide arrives', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const consent = { authorize: jest.fn() };
  const services = createAiFeatureServices(consent);
  await render(
    <AiFeatureSharedNavigationStateProvider>
      <NavigationRouteAdapter
        controller={controller}
        contentLayoutOwner={appContentLayoutOwner}
        rootTabs={{ activeTab: 'overview', onSelect: jest.fn() }}
      >
        {actions => (
          <ConversationOverviewContent.Provider
            value={{ body: <Text>Overview content</Text> }}
          >
            <AppConversationScene
              actions={actions}
              defaultConversation
              consent={consent}
              services={services}
            />
          </ConversationOverviewContent.Provider>
        )}
      </NavigationRouteAdapter>
    </AiFeatureSharedNavigationStateProvider>,
  );

  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  const root = screen.getByTestId('navigation-keyboard-avoiding-root');
  const viewport = screen.getByTestId('navigation-visible-viewport');
  const surface = screen.getByTestId('assistant-floating-surface');
  const composer = screen.getByTestId('rag-conversation-composer');
  const input = screen.getByTestId('rag-conversation-input');
  const scroll = screen.getByTestId('navigation-route-scroll');
  const windowBounds = {
    x: 0,
    y: 0,
    width: dockedFrame.width,
    height: windowHeight,
  };
  const dockedKeyboardFrame = {
    x: dockedFrame.screenX,
    y: dockedFrame.screenY,
    width: dockedFrame.width,
    height: dockedFrame.height,
  };
  const layout = (view: typeof root, height: number) =>
    fireEvent(view, 'layout', {
      nativeEvent: { layout: { ...windowBounds, height } },
    });
  const publishGeometry = (keyboard?: typeof dockedKeyboardFrame) =>
    fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        windowBounds,
        viewportBounds: windowBounds,
        navigationSide: 'right',
        safeAreaInsets: { top: 0, right: 0, bottom: 30, left: 0 },
        reservedRegionsSupported: false,
        reservedRegions: [],
        dockedKeyboardFrame: keyboard,
      },
    });

  await publishGeometry();
  await layout(root, windowHeight);
  await layout(viewport, windowHeight);
  await fireEvent.changeText(input, 'Retained draft');
  expect(composer).toHaveStyle({ paddingBottom: 30 });

  // The React Native will-show event can resize the root before the native
  // guide publishes. The Overview composer should keep its gap in both states.
  await emitKeyboard('keyboardWillShow', keyboardEvent(dockedFrame));
  expect(rootPadding()).toBe(keyboardHeight);
  await layout(viewport, windowHeight - rootPadding());
  expect(surface).not.toHaveStyle({ marginBottom: keyboardHeight });
  expect(composer).toHaveStyle({ paddingBottom: 4 });

  await publishGeometry(dockedKeyboardFrame);
  expect(surface).not.toHaveStyle({ marginBottom: keyboardHeight });
  expect(composer).toHaveStyle({ paddingBottom: 4 });

  await emitKeyboard('keyboardWillHide', keyboardEvent(emptyFrame));
  await publishGeometry();
  await layout(viewport, windowHeight - rootPadding());
  expect(rootPadding()).toBe(0);
  expect(composer).toHaveStyle({ paddingBottom: 30 });
  expect(screen.getByTestId('rag-conversation-input')).toBe(input);
  expect(input).toHaveDisplayValue('Retained draft');
  expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
});
