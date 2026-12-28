import '../../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { AiFeatureRoute } from '../AiFeatureRoute';
import { createAiFeatureServices } from '../featureServices';
import type { AiFeatureServices } from '../featureServices';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
} from '../../../navigation/navigationGeometry';

jest.mock('../featureServices');

const originalWindow = Dimensions.get('window');
const noInsets = { top: 0, right: 0, bottom: 0, left: 0 };

function viewport(width: number, height: number, fontScale = 1) {
  return { ...originalWindow, width, height, fontScale };
}

function geometry(
  width: number,
  height: number,
  divided: boolean,
): NavigationGeometryPayload {
  return {
    windowBounds: { x: 0, y: 0, width, height },
    safeAreaInsets: noInsets,
    reservedRegionsSupported: divided,
    reservedRegions: divided
      ? [
          {
            id: 'duo-division',
            kind: 'division',
            frame: { x: 640, y: 0, width: 120, height },
            margins: noInsets,
            isActive: true,
          },
        ]
      : [],
  };
}

function expectHistoryInsideMeasuredRegion(payload: NavigationGeometryPayload) {
  const snapshot = createNavigationGeometrySnapshot(payload);
  expect(snapshot).not.toBeNull();
  if (!snapshot) return;
  const region = snapshot.usableRegions
    .filter(item => item.height >= snapshot.safeAreaFrame.height * 0.6)
    .sort((left, right) => right.width - left.width || left.x - right.x)[0];
  expect(region).toBeDefined();
  if (!region) return;

  const layout = StyleSheet.flatten(
    screen.getByTestId('summary-history-columns').props.style,
  );
  const primary = StyleSheet.flatten(
    screen.getByTestId('summary-history-columns-primary').props.style,
  );
  const start = snapshot.safeAreaFrame.x + Number(layout?.marginStart ?? 0);
  const end = start + Number(primary?.width ?? 0);
  expect(layout?.flexDirection).toBe('column');
  expect(screen.queryByTestId('summary-history-columns-secondary')).toBeNull();
  expect(start).toBeGreaterThanOrEqual(region.x - 0.5);
  expect(end).toBeLessThanOrEqual(region.x + region.width + 0.5);
}

beforeEach(() => {
  Dimensions.set({ window: viewport(1400, 900) });
});

afterEach(() => {
  Dimensions.set({ window: originalWindow });
});

test('keeps the saved summary list in a measured region and reads it again on reentry', async () => {
  const history = {
    list: jest.fn(async () => [
      {
        id: 'saved',
        createdAt: '2035-01-01T00:00:00Z',
        modelName: 'Synthetic',
      },
    ]),
    read: jest.fn(async () => null),
  };
  jest.mocked(createAiFeatureServices).mockReturnValue({
    conversationSessionOptions: () => ({}),
    summaryHistory: history,
  } as unknown as AiFeatureServices);
  const onBack = jest.fn();
  const view = await render(
    <AiFeatureRoute initialRoute="summary-history" onBack={onBack} />,
  );
  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  const duoGeometry = geometry(1400, 900, true);
  await fireEvent(sensor, 'geometryChange', { nativeEvent: duoGeometry });
  expect(await screen.findByTestId('summary-history-screen')).toBeTruthy();
  expect(screen.queryByTestId('symptom-summary-generate')).toBeNull();
  await screen.findByRole('button', { name: /Synthetic/ });
  expectHistoryInsideMeasuredRegion(duoGeometry);

  const largeTextGeometry = geometry(390, 844, false);
  await act(async () => {
    Dimensions.set({ window: viewport(390, 844, 2) });
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: largeTextGeometry,
    });
  });
  expectHistoryInsideMeasuredRegion(largeTextGeometry);
  expect(await screen.findByRole('button', { name: /Synthetic/ })).toBeTruthy();

  await fireEvent.press(screen.getByTestId('navigation-back'));
  expect(screen.queryByTestId('summary-history-screen')).toBeNull();
  await view.unmount();
  await render(
    <AiFeatureRoute initialRoute="summary-history" onBack={onBack} />,
  );
  expect(await screen.findByRole('button', { name: /Synthetic/ })).toBeTruthy();
  expect(history.list).toHaveBeenCalledTimes(2);
  expect(history.read).not.toHaveBeenCalled();
});

test('active conversation history does not repeat the saved AI results shortcut', async () => {
  const history = {
    list: jest.fn(async () => []),
    read: jest.fn(async () => undefined),
  };
  jest.mocked(createAiFeatureServices).mockReturnValue({
    conversationSessionOptions: () => ({}),
    summaryHistory: history,
  } as unknown as AiFeatureServices);
  await render(
    <AiFeatureRoute initialRoute="conversation-history" onBack={jest.fn()} />,
  );
  expect(
    await screen.findByTestId('conversation-read-only-transcript'),
  ).toBeVisible();
  expect(screen.getByTestId('rag-conversation-history')).toBeVisible();
  expect(
    screen.queryByTestId('conversation-history-saved-outputs-title'),
  ).toBeNull();
  expect(screen.queryByTestId('conversation-saved-analysis')).toBeNull();
  expect(history.list).not.toHaveBeenCalled();
  expect(history.read).not.toHaveBeenCalled();
});
