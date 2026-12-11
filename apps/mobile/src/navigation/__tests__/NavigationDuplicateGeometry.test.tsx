import { fireEvent, render, screen } from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { View } from 'react-native';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationViewport } from '../NavigationViewport';
import { openGeometry } from '../__fixtures__/navigationOpenGeometry';
import { useNavigationContentFrame } from '../navigationContentFrame';
import { useNavigationOcclusion } from '../useNavigationContentInset';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('does not republish cloned equal frames and admits new measurements on each window epoch', async () => {
  const committed = jest.fn();
  function Probe() {
    const frame = useNavigationContentFrame();
    const occlusion = useNavigationOcclusion();
    useLayoutEffect(() => {
      committed(frame?.availableContentFrame, occlusion);
    }, [frame, occlusion]);
    return null;
  }
  await render(
    <NavigationGeometryProvider>
      <NavigationViewport childHandlesSafeArea actionBar={<View />}>
        <Probe />
      </NavigationViewport>
    </NavigationGeometryProvider>,
  );
  const a = { x: 0, y: 0, width: 951, height: 669 };
  const b = { ...a, height: 569 };
  const payload = {
    ...openGeometry,
    hasHinge: true,
    navigationSide: 'right' as const,
  };
  async function geometry(bounds: typeof a) {
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      {
        nativeEvent: {
          ...payload,
          windowBounds: { ...bounds },
          viewportBounds: { ...bounds },
        },
      },
    );
  }
  async function layout(id: string, bounds: typeof a) {
    await fireEvent(screen.getByTestId(id), 'layout', {
      nativeEvent: { layout: { ...bounds } },
    });
  }
  const viewport = 'navigation-visible-viewport';
  await geometry(a);
  const measuredA = { ...a, height: 649 };
  await layout(viewport, measuredA);
  const initial = committed.mock.lastCall?.[0];
  expect(initial).toMatchObject({ width: 867, height: 649 });
  for (const [id, bounds] of [
    [viewport, measuredA],
    ['navigation-content-region', { ...a, width: 867 }],
    ['navigation-action-bar-overlay', { ...a, y: 584, height: 85 }],
  ] as const) {
    await layout(id, bounds);
    committed.mockClear();
    for (let i = 0; i < 3; i++) await layout(id, bounds);
    expect(committed).not.toHaveBeenCalled();
    await layout(id, { ...bounds, height: 0 });
    await layout(id, bounds);
    expect(committed).toHaveBeenCalledTimes(id === viewport ? 0 : 2);
  }
  await geometry(b);
  expect(committed.mock.lastCall?.[0]).toMatchObject({ height: 569 });
  await layout(viewport, { ...b, height: 549 });
  expect(committed.mock.lastCall?.[0]).toMatchObject({ height: 549 });
  await geometry(a);
  expect(committed.mock.lastCall?.[0]).toMatchObject({ height: 669 });
  await layout(viewport, measuredA);
  expect(committed.mock.lastCall?.[0]).toEqual(initial);
});
