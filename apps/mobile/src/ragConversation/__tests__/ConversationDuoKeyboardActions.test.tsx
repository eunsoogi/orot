import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Dimensions, Keyboard } from 'react-native';
import type { KeyboardEvent } from 'react-native';
import { AiFeatureRoute } from '../../aiFeatures/integration/AiFeatureRoute';
import {
  apple,
  localData,
  selectionStore,
} from '../../aiFeatures/integration/featureServiceFixtures';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
const originalWindow = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: originalWindow }));

test('keeps Duo actions contextual when its small window requires bottom navigation', async () => {
  Dimensions.set({
    window: { ...originalWindow, width: 320, height: 720, fontScale: 1 },
  });
  await render(
    <AiFeatureRoute
      initialRoute="conversation-follow-up"
      onBack={jest.fn()}
      serviceDependencies={{
        selectedAi: {
          selectionStore: selectionStore({
            providerId: apple.provider.id,
            modelId: apple.modelId,
          }),
          loadAppleOption: async () => apple,
        },
        loadLocalData: async () => localData([]).data,
      }}
    />,
  );
  const geometry: NavigationGeometryPayload = {
    windowBounds: { x: 0, y: 0, width: 320, height: 720 },
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    reservedRegionsSupported: true,
    hasHinge: true,
    reservedRegions: [
      {
        id: 'hinge',
        kind: 'division',
        frame: { x: 315, y: 0, width: 5, height: 720 },
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
        isActive: false,
      },
    ],
  };
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor'),
    'geometryChange',
    { nativeEvent: geometry },
  );
  expect(screen.queryByTestId('navigation-right-rail-host')).toBeNull();
  expect(screen.queryByTestId('rag-conversation-sessions-toggle')).toBeNull();
  expect(screen.queryByTestId('rag-conversation-new-session')).toBeNull();
  expect(screen.queryByTestId('rag-conversation-history-glass')).toBeNull();
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    'draft',
  );
  expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
    'draft',
  );
});

test('keeps the Duo side placement under full keyboard occlusion and restores page actions', async () => {
  // Every keyboard listener receives the event, as React Native delivers it.
  const listeners: Record<string, ((event: KeyboardEvent) => unknown)[]> = {};
  const emit = (name: string, frame: KeyboardEvent['endCoordinates']) =>
    listeners[name]?.forEach(callback =>
      callback({
        endCoordinates: frame,
        isEventFromThisApp: true,
      } as KeyboardEvent),
    );
  const listener = jest
    .spyOn(Keyboard, 'addListener')
    .mockImplementation((name, callback) => {
      (listeners[name] ??= []).push(callback);
      return { remove: jest.fn() };
    });
  try {
    Dimensions.set({
      window: { ...originalWindow, width: 1400, height: 900, fontScale: 1 },
    });
    await render(
      <AiFeatureRoute
        initialRoute="conversation-follow-up"
        onBack={jest.fn()}
        serviceDependencies={{
          selectedAi: {
            selectionStore: selectionStore({
              providerId: apple.provider.id,
              modelId: apple.modelId,
            }),
            loadAppleOption: async () => apple,
          },
          loadLocalData: async () => localData([]).data,
        }}
      />,
    );
    const geometry: NavigationGeometryPayload = {
      windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
      safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [
        {
          id: 'hinge',
          kind: 'division',
          frame: { x: 640, y: 0, width: 120, height: 900 },
          margins: { top: 0, right: 0, bottom: 0, left: 0 },
          isActive: true,
        },
      ],
    };
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      { nativeEvent: geometry },
    );
    await waitFor(() =>
      expect(screen.getByTestId('navigation-right-rail-host')).toBeTruthy(),
    );
    expect(listeners.keyboardDidShow?.length).toBeGreaterThan(0);
    // A local keyboard docked to the 900 pt window bottom.
    await act(async () =>
      emit('keyboardDidShow', {
        screenX: 0,
        screenY: 50,
        width: 1400,
        height: 850,
      }),
    );
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      {
        nativeEvent: {
          ...geometry,
          navigationSide: 'bottom',
          navigationFrame: { x: 0, y: 0, width: 640, height: 60 },
        },
      },
    );
    expect(screen.getByTestId('navigation-right-rail-host')).toBeTruthy();
    expect(screen.queryByTestId('navigation-bar-native-surface')).toBeNull();
    expect(screen.getByTestId('navigation-right-rail').props.actions).toEqual(
      [],
    );
    expect(screen.queryByTestId('navigation-page-action-surface')).toBeNull();
    await act(async () =>
      emit('keyboardDidHide', {
        screenX: 0,
        screenY: 900,
        width: 1400,
        height: 0,
      }),
    );
    expect(screen.getByTestId('navigation-right-rail-host')).toBeTruthy();
    expect(screen.queryByTestId('rag-conversation-sessions-toggle')).toBeNull();
    expect(screen.queryByTestId('rag-conversation-new-session')).toBeNull();
    expect(screen.queryByTestId('rag-conversation-history-glass')).toBeNull();
  } finally {
    listener.mockRestore();
  }
});

// This fixture isolates native geometry; protected continuity is covered by real SQLite tests.
jest.mock('../../aiFeatures/integration/continuousSessionOption', () => ({
  continuousSessionOption: () => ({}),
}));
